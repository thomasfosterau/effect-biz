import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import { strict as strictValidation } from "@distilled.cloud/core/response-validation";
import {
  Customer,
  PaymentIntent,
  Price,
  Product,
  Refund,
  Subscription,
  PaymentAuthenticationError,
  PaymentConfigError,
  PaymentInvalidRequestError,
  PaymentNetworkError,
  PaymentProviderError,
  PaymentRateLimitError,
  type PaymentsError,
} from "@thomasfosterau/effect-biz/Payments";
import type { StripeHttpConfig } from "../src/StripeHttp.ts";
import * as StripePayments from "../src/StripePayments.ts";
import {
  type CapturedRequest,
  jsonResponse,
  reachableFrom,
  capabilitiesOverStub,
  stubFetch,
  stubStripe,
  TEST_KEY,
  withTestClock,
  throwing,
} from "./support.ts";
import { countsOf } from "../../../tests/metrics.ts";
import customer from "./fixtures/basil/customer.json" with { type: "json" };
import basilSubscription from "./fixtures/basil/subscription.json" with { type: "json" };

/**
 * `StripePayments` on Distilled's operations: what reaches the wire,
 * and how each failure Distilled reports lands on the neutral channel. The
 * expectations are `StripeHttp`'s (`tests/StripeHttp.test.ts`).
 */

type Capabilities = Layer.Success<typeof StripePayments.capabilities>;

/**
 * The version the capabilities pin; `tests/distilledApiVersion.test.ts`
 * checks it against the installed Distilled release.
 */
const { DISTILLED_API_VERSION } = StripePayments;

const config = (over: Partial<StripeHttpConfig> = {}): StripeHttpConfig => ({
  apiKey: Redacted.make(TEST_KEY),
  ...over,
});

/**
 * `StripePayments.layer(config(options))` over `FetchHttpClient.layer`, whose
 * `fetch` each case points at its stub (see {@link over}). The client reads
 * its configuration when built, so a group of cases sharing a configuration
 * is one `layer(wire(options))` block.
 */
const wire = (options: Partial<StripeHttpConfig> = {}) =>
  Layer.provideMerge(StripePayments.layer(config(options)), FetchHttpClient.layer);

/**
 * Run `effect` over a stubbed `fetch` answering with `handler`, under a
 * `TestClock` so backoff elapses at once. It needs a {@link wire} layer.
 */
const over = <A, E>(
  effect: Effect.Effect<A, E, Capabilities>,
  handler: (request: CapturedRequest, attempt: number) => Response | Promise<Response>,
) => {
  const { fetch, calls } = stubFetch(handler);
  const result = withTestClock(effect.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)));
  return { result, calls };
};

/** A value as `JSON.stringify` writes it. */
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * The neutral failure of one `Customer.create` answered with `status` and
 * `body`. It needs a {@link wire} layer that does not retry (`maxNetworkRetries: 0`).
 */
const failure = (status: number, body: Schema.Json, headers: Record<string, string> = {}) =>
  over(Effect.flip(Customer.create({ email: "a@example.com" })), () =>
    Predicate.isString(body)
      ? new Response(body, { status, headers })
      : jsonResponse(status, body, headers),
  ).result;

/** One call of every operation, with the method and path it must reach. */
const everyCall: ReadonlyArray<
  readonly [string, Effect.Effect<unknown, PaymentsError, Capabilities>, string]
> = [
  ["Customer.create", Customer.create({ email: "a@example.com" }), "POST /v1/customers"],
  ["Customer.retrieve", Customer.retrieve("cus_1"), "GET /v1/customers/cus_1"],
  ["Customer.update", Customer.update("cus_1", { name: "A" }), "POST /v1/customers/cus_1"],
  ["Customer.del", Customer.del("cus_1"), "DELETE /v1/customers/cus_1"],
  ["Customer.list", Customer.list(), "GET /v1/customers"],
  ["Product.retrieve", Product.retrieve("prod_1"), "GET /v1/products/prod_1"],
  ["Product.update", Product.update("prod_1", { active: false }), "POST /v1/products/prod_1"],
  ["Product.del", Product.del("prod_1"), "DELETE /v1/products/prod_1"],
  ["PaymentIntent.retrieve", PaymentIntent.retrieve("pi_1"), "GET /v1/payment_intents/pi_1"],
  ["PaymentIntent.cancel", PaymentIntent.cancel("pi_1"), "POST /v1/payment_intents/pi_1/cancel"],
  ["Subscription.cancel", Subscription.cancel("sub_1"), "DELETE /v1/subscriptions/sub_1"],
];

layer(capabilitiesOverStub)("StripePayments pins the API version", (it) => {
  it.effect.each(everyCall)("%s sends Stripe-Version: DISTILLED_API_VERSION", ([_, call, route]) =>
    Effect.gen(function* () {
      const stub = stubStripe(() => ({}));
      yield* Effect.exit(call.pipe(Effect.provideService(FetchHttpClient.Fetch, stub.fetch)));
      expect(stub.calls).toHaveLength(1);
      expect(`${stub.calls[0]?.method} ${stub.calls[0]?.path}`).toBe(route);
      expect(stub.calls[0]?.headers.get("stripe-version")).toBe(DISTILLED_API_VERSION);
    }),
  );
});

layer(wire())("StripePayments request policy", (it) => {
  it.effect("authenticates with the key as a bearer token and accepts JSON", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Customer.retrieve("cus_1"), () => jsonResponse(200, customer));
      yield* result;
      expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
      expect(calls[0]?.headers.get("accept")).toBe("application/json");
    }),
  );

  it.effect("refuses redirects, keeping other fetch defaults", () =>
    Effect.gen(function* () {
      const { fetch, calls } = stubFetch(() => jsonResponse(200, customer));
      yield* Customer.retrieve("cus_1").pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.provideService(FetchHttpClient.RequestInit, { credentials: "omit" }),
      );
      expect(calls[0]?.init.redirect).toBe("error");
      expect(calls[0]?.init.credentials).toBe("omit");
    }),
  );

  /** Every operation that takes a path id, as the resource it names and the call for an id. */
  const pathIdCalls: ReadonlyArray<
    readonly [string, string, (id: string) => Effect.Effect<unknown, PaymentsError, Capabilities>]
  > = [
    ["Customer.retrieve", "customer", (id) => Customer.retrieve(id)],
    ["Customer.update", "customer", (id) => Customer.update(id, { name: "A" })],
    ["Customer.del", "customer", (id) => Customer.del(id)],
    ["Product.retrieve", "product", (id) => Product.retrieve(id)],
    ["Product.update", "product", (id) => Product.update(id, { active: false })],
    ["Product.del", "product", (id) => Product.del(id)],
    ["Price.retrieve", "price", (id) => Price.retrieve(id)],
    ["Price.update", "price", (id) => Price.update(id, { active: false })],
    ["PaymentIntent.retrieve", "payment intent", (id) => PaymentIntent.retrieve(id)],
    ["PaymentIntent.update", "payment intent", (id) => PaymentIntent.update(id, { amount: 1 })],
    ["PaymentIntent.confirm", "payment intent", (id) => PaymentIntent.confirm(id)],
    ["PaymentIntent.cancel", "payment intent", (id) => PaymentIntent.cancel(id)],
    ["Subscription.retrieve", "subscription", (id) => Subscription.retrieve(id)],
    [
      "Subscription.update",
      "subscription",
      (id) => Subscription.update(id, { cancelAtPeriodEnd: true }),
    ],
    ["Subscription.cancel", "subscription", (id) => Subscription.cancel(id)],
    ["Refund.retrieve", "refund", (id) => Refund.retrieve(id)],
    ["Refund.update", "refund", (id) => Refund.update(id, { metadata: { a: "b" } })],
  ];
  const badIds = pathIdCalls.flatMap(([name, resource, call]) =>
    (
      [
        ["an empty", ""],
        // SAFETY: `undefined` stands for an id from untyped code.
        ["an undefined", undefined as never],
      ] as const
    ).map(([label, id]) => [name, label, resource, call(id)] as const),
  );
  it.effect.each(badIds)(
    "%s refuses %s id instead of addressing another endpoint",
    ([_, _id, resource, call]) =>
      Effect.gen(function* () {
        const { result, calls } = over(Effect.flip(Effect.asVoid(call)), () =>
          jsonResponse(200, customer),
        );
        const error = yield* result;
        expect(error).toBeInstanceOf(PaymentInvalidRequestError);
        expect(error).toMatchObject({ param: Option.some("id") });
        expect(error.message).toBe(`The ${resource} id must be a non-empty string`);
        expect(calls).toHaveLength(0);
      }),
  );

  it.effect("encodes an id as one path segment", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Effect.exit(Customer.retrieve("cus/../1")), () =>
        jsonResponse(200, customer),
      );
      yield* result;
      expect(calls[0]?.url.pathname).toBe("/v1/customers/cus%2F..%2F1");
    }),
  );

  it.effect("retries a 5xx, reusing one generated Idempotency-Key, then succeeds", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Customer.create({ email: "a@example.com" }), (_r, attempt) =>
        attempt < 3
          ? jsonResponse(500, { error: { type: "api_error" } })
          : jsonResponse(200, customer),
      );
      expect((yield* result).id).toBe(customer.id);
      const keys = calls.map((call) => call.headers.get("idempotency-key"));
      expect(keys).toHaveLength(3);
      expect(keys[0]).toMatch(/^effect-payments-retry-/);
      expect(Array.dedupe(keys)).toHaveLength(1);
    }),
  );

  it.effect("defers to Stripe-Should-Retry", () =>
    Effect.gen(function* () {
      const never = over(Effect.flip(Customer.create({ email: "a@example.com" })), () =>
        jsonResponse(500, { error: { type: "api_error" } }, { "stripe-should-retry": "false" }),
      );
      yield* never.result;
      expect(never.calls).toHaveLength(1);

      const always = over(Customer.create({ email: "a@example.com" }), (_r, attempt) =>
        attempt === 1
          ? jsonResponse(
              400,
              { error: { type: "invalid_request_error", message: "retry me" } },
              { "stripe-should-retry": "true" },
            )
          : jsonResponse(200, customer),
      );
      yield* always.result;
      expect(always.calls).toHaveLength(2);
    }),
  );

  it.effect("does not retry a 4xx", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Effect.flip(Customer.retrieve("cus_x")), () =>
        jsonResponse(404, {
          error: { type: "invalid_request_error", message: "No such customer" },
        }),
      );
      expect(yield* result).toMatchObject({
        _tag: "PaymentInvalidRequestError",
        statusCode: Option.some(404),
      });
      expect(calls).toHaveLength(1);
    }),
  );

  it.effect("waits out Retry-After before retrying", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Customer.retrieve("cus_1"), (_r, attempt) =>
        attempt === 1 ? jsonResponse(503, {}, { "retry-after": "3" }) : jsonResponse(200, customer),
      );
      yield* result;
      expect(calls).toHaveLength(2);
    }),
  );

  it.effect("retries a connection failure, then reports it as PaymentNetworkError", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Effect.flip(Customer.retrieve("cus_1")), () =>
        throwing(new TypeError("fetch failed")),
      );
      const error = yield* result;
      expect(calls).toHaveLength(3);
      expect(error).toBeInstanceOf(PaymentNetworkError);
      expect(error.message).toContain("Request was retried 2 times");
    }),
  );
});

layer(wire({ maxNetworkRetries: 0, timeout: 5_000 }))(
  "StripePayments maps every Distilled failure onto the neutral channel",
  (it) => {
    it.effect("InvalidRequestError → PaymentInvalidRequestError with the param", () =>
      Effect.gen(function* () {
        const error = yield* failure(400, {
          error: {
            type: "invalid_request_error",
            code: "parameter_invalid_empty",
            message: "You passed an empty string for 'email'.",
            param: "email",
            doc_url: null,
          },
        });
        expect(error).toBeInstanceOf(PaymentInvalidRequestError);
        expect(error).toMatchObject({
          message: "You passed an empty string for 'email'.",
          param: Option.some("email"),
          statusCode: Option.some(400),
        });
      }),
    );

    it.effect(
      "CardError → PaymentProviderError with Stripe's code and the whole vendor error",
      () =>
        Effect.gen(function* () {
          const vendor = {
            type: "card_error",
            code: "card_declined",
            decline_code: "insufficient_funds",
            message: "Your card has insufficient funds.",
            payment_intent: { id: "pi_1", status: "requires_payment_method" },
          };
          const error = yield* failure(402, { error: vendor });
          expect(error).toBeInstanceOf(PaymentProviderError);
          expect(error).toMatchObject({
            code: Option.some("card_declined"),
            statusCode: Option.some(402),
            provider: "stripe",
            message: "Your card has insufficient funds.",
          });
          expect(error).toHaveProperty("cause", Option.some(vendor));
        }),
    );

    it.effect("IdempotencyError → PaymentProviderError coded as the SDK's error kind", () =>
      Effect.gen(function* () {
        const error = yield* failure(400, {
          error: {
            type: "idempotency_error",
            message: "Keys can only be reused with the same body",
          },
        });
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({
          code: Option.some("StripeIdempotencyError"),
          statusCode: Option.some(400),
        });
      }),
    );

    it.effect("ApiError → PaymentProviderError", () =>
      Effect.gen(function* () {
        const error = yield* failure(500, {
          error: { type: "api_error", message: "Something broke" },
        });
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({
          code: Option.some("StripeAPIError"),
          message: "Something broke",
          statusCode: Option.some(500),
        });
      }),
    );

    it.effect("PaymentError (a 402 of no known type) → PaymentProviderError", () =>
      Effect.gen(function* () {
        const error = yield* failure(402, {
          error: { type: "payment_error", code: "payment_failed", message: "Payment failed" },
        });
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({
          code: Option.some("payment_failed"),
          statusCode: Option.some(402),
        });
      }),
    );

    it.effect("ExternalDependencyFailed (a 424) → PaymentProviderError", () =>
      Effect.gen(function* () {
        const error = yield* failure(424, {
          error: { type: "external_dependency_error", message: "Upstream failed" },
        });
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({
          code: Option.some("StripeUnknownError"),
          statusCode: Option.some(424),
        });
      }),
    );

    it.effect("UnknownStripeError (no error envelope) → PaymentProviderError from the status", () =>
      Effect.gen(function* () {
        const error = yield* failure(503, "<html>gateway</html>");
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error.message).toContain("503");
        expect(error).toMatchObject({
          statusCode: Option.some(503),
          code: Option.some("StripeAPIError"),
        });
      }),
    );

    it.effect.each(["authentication_error", "invalid_request_error"])(
      "Unauthorized → PaymentAuthenticationError, whatever the body's type (%s)",
      (type) =>
        Effect.gen(function* () {
          const error = yield* failure(401, {
            error: { type, message: "Invalid API Key provided: sk_test_****4242" },
          });
          expect(error).toBeInstanceOf(PaymentAuthenticationError);
          expect(error).toMatchObject({ statusCode: Option.some(401) });
        }),
    );

    it.effect("Forbidden → PaymentProviderError coded as a permission error", () =>
      Effect.gen(function* () {
        const error = yield* failure(403, {
          error: {
            type: "invalid_request_error",
            message: "The provided key does not have access",
          },
        });
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({
          code: Option.some("StripePermissionError"),
          statusCode: Option.some(403),
        });
      }),
    );

    it.effect("TooManyRequests → PaymentRateLimitError with Retry-After", () =>
      Effect.gen(function* () {
        const error = yield* failure(
          429,
          { error: { type: "rate_limit_error", message: "Too many requests" } },
          { "retry-after": "7" },
        );
        expect(error).toBeInstanceOf(PaymentRateLimitError);
        expect(error).toMatchObject({ message: "Too many requests", retryAfter: Option.some(7) });
      }),
    );

    it.effect("NotFound → PaymentInvalidRequestError (Stripe's resource_missing)", () =>
      Effect.gen(function* () {
        const error = yield* failure(404, {
          error: {
            type: "invalid_request_error",
            code: "resource_missing",
            message: "No such customer",
          },
        });
        expect(error).toBeInstanceOf(PaymentInvalidRequestError);
        expect(error).toMatchObject({ statusCode: Option.some(404) });
      }),
    );

    it.effect("a 2xx whose body is not JSON → PaymentProviderError", () =>
      Effect.gen(function* () {
        const error = yield* failure(200, "not json");
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error.message).toBe("Invalid JSON received from the Stripe API");
      }),
    );

    it.effect("never carries the key in an error, at any depth", () =>
      Effect.gen(function* () {
        const auth = yield* failure(401, {
          error: { type: "authentication_error", message: "Invalid API Key" },
        });
        const card = yield* failure(402, {
          error: { type: "card_error", code: "card_declined", message: "Your card was declined." },
        });
        const network = yield* over(Effect.flip(Customer.retrieve("cus_1")), () =>
          throwing(new TypeError("fetch failed")),
        ).result;
        const timeout = yield* over(
          Effect.flip(Customer.retrieve("cus_1")),
          (request) =>
            new Promise<Response>((_resolve, reject) => {
              request.init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            }),
        ).result;
        expect(network).toBeInstanceOf(PaymentNetworkError);
        expect(timeout).toBeInstanceOf(PaymentNetworkError);
        Array.forEach([auth, card, network, timeout], (error) => {
          // `JSON.stringify` (which `toJson` runs) and `String` go through
          // Effect's `Headers` redaction, so they would miss a request kept
          // anywhere in the error; walk every value it holds instead.
          const reachable = reachableFrom(error);
          expect(reachable.strings.filter((value) => value.includes(TEST_KEY))).toEqual([]);
          expect(reachable.objects.filter(HttpClientError.isHttpClientError)).toEqual([]);
          expect(reachable.objects.filter(HttpClientRequest.isHttpClientRequest)).toEqual([]);
          expect(toJson(error)).not.toContain(TEST_KEY);
          expect(String(error)).not.toContain(TEST_KEY);
        });
      }),
    );
  },
);

layer(wire())("StripePayments pins the API version", (it) => {
  it.effect("pins it on every attempt of a retried request", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Customer.retrieve("cus_1"), (_request, attempt) =>
        attempt < 3 ? jsonResponse(503, {}) : jsonResponse(200, customer),
      );
      yield* result;
      expect(calls.map((call) => call.headers.get("stripe-version"))).toEqual([
        DISTILLED_API_VERSION,
        DISTILLED_API_VERSION,
        DISTILLED_API_VERSION,
      ]);
    }),
  );
});

layer(wire({ apiVersion: "2025-07-30.basil", baseUrl: "http://localhost:12111" }))(
  "StripePayments pins the API version",
  (it) => {
    it.effect("sends a configured version and base URL instead", () =>
      Effect.gen(function* () {
        const { result, calls } = over(Customer.retrieve("cus_1"), () =>
          jsonResponse(200, customer),
        );
        yield* result;
        expect(calls[0]?.url.toString()).toBe("http://localhost:12111/v1/customers/cus_1");
        expect(calls[0]?.headers.get("stripe-version")).toBe("2025-07-30.basil");
      }),
    );
  },
);

layer(wire({ stripeAccount: "acct_config" }))("StripePayments request policy", (it) => {
  it.effect("sends the configured connected account", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Customer.retrieve("cus_1"), () => jsonResponse(200, customer));
      yield* result;
      expect(calls[0]?.headers.get("stripe-account")).toBe("acct_config");
    }),
  );
});

layer(wire({ stripeAccount: "" }))("StripePayments request policy", (it) => {
  it.effect("refuses an empty connected account before sending anything", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Effect.flip(Customer.retrieve("cus_1")), () =>
        jsonResponse(200, customer),
      );
      expect(yield* result).toBeInstanceOf(PaymentInvalidRequestError);
      expect(calls).toHaveLength(0);
    }),
  );
});

layer(wire({ maxNetworkRetries: 1 }))("StripePayments request policy", (it) => {
  it.effect("gives up after maxNetworkRetries, failing with the last error", () =>
    Effect.gen(function* () {
      const { result, calls } = over(Effect.flip(Customer.create({ email: "a@example.com" })), () =>
        jsonResponse(409, { error: { type: "invalid_request_error", message: "Lock timeout" } }),
      );
      const error = yield* result;
      expect(calls).toHaveLength(2);
      expect(error).toBeInstanceOf(PaymentInvalidRequestError);
      expect(error).toMatchObject({ statusCode: Option.some(409) });
    }),
  );
});

layer(wire({ maxNetworkRetries: 0, timeout: 5_000 }))("StripePayments request policy", (it) => {
  it.effect("times out a hung attempt as a network error", () =>
    Effect.gen(function* () {
      const { result } = over(
        Effect.flip(Customer.retrieve("cus_1")),
        (request) =>
          new Promise<Response>((_resolve, reject) => {
            request.init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      );
      const error = yield* result;
      expect(error).toBeInstanceOf(PaymentNetworkError);
      expect(error.message).toContain("timed out after 5000 ms");
    }),
  );
});

layer(wire({ maxNetworkRetries: 0, timeout: "2 seconds" }))("StripePayments calls", (it) => {
  it.effect("takes the timeout as a duration", () =>
    Effect.gen(function* () {
      const error = yield* over(
        Effect.flip(Customer.retrieve("cus_1")),
        () => new Promise<Response>(() => {}),
      ).result;
      expect(error.message).toContain("timed out after 2000 ms");
    }),
  );

  it.effect("are counted by capability and outcome, and by nothing of the customer", () =>
    Effect.gen(function* () {
      const found = over(Customer.retrieve("cus_1"), () => jsonResponse(200, customer)).result;
      const declined = over(Effect.flip(Customer.retrieve("cus_1")), () =>
        jsonResponse(401, {
          error: { type: "authentication_error", message: "Invalid API Key" },
        }),
      ).result;
      // Refused before anything is sent: a call all the same.
      const refused = over(Effect.flip(Product.retrieve("")), () => jsonResponse(200, {})).result;
      const counts = yield* countsOf(
        "effect_biz_payments_calls",
        Effect.all([found, found, declined, refused], { concurrency: 1 }),
      );
      expect(counts).toEqual([
        [{ provider: "stripe", capability: "Customers", outcome: "success" }, 2],
        [{ provider: "stripe", capability: "Customers", outcome: "PaymentAuthenticationError" }, 1],
        [{ provider: "stripe", capability: "Products", outcome: "PaymentInvalidRequestError" }, 1],
      ]);
    }),
  );
});

layer(Layer.provideMerge(wire({ apiVersion: "2025-08-27.basil" }), strictValidation))(
  "StripePayments request policy",
  (it) => {
    it.effect("keeps lenient validation when the caller asks Distilled for strict", () =>
      Effect.gen(function* () {
        // A layer configured with an older API version than the one Distilled's
        // schemas describe (2025-08-27.basil, before DISTILLED_API_VERSION) gets
        // responses strict validation would refuse: this basil subscription lacks
        // fields Distilled marks required.
        const { fetch, calls } = stubFetch(() => jsonResponse(200, basilSubscription));
        const subscription = yield* Subscription.retrieve(basilSubscription.id).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );
        expect(subscription.id).toBe(basilSubscription.id);
        expect(calls[0]?.headers.get("stripe-version")).toBe("2025-08-27.basil");
      }),
    );
  },
);

layer(wire())("StripePayments maps every Distilled failure onto the neutral channel", (it) => {
  it.effect("an operation's own error class (ProductHasPrices) → PaymentInvalidRequestError", () =>
    Effect.gen(function* () {
      const { result } = over(Effect.flip(Product.del("prod_1")), () =>
        jsonResponse(400, {
          error: {
            type: "invalid_request_error",
            message:
              "This product cannot be deleted because it has one or more user-created prices.",
          },
        }),
      );
      const error = yield* result;
      expect(error).toBeInstanceOf(PaymentInvalidRequestError);
      expect(error.message).toContain("user-created prices");
    }),
  );
});

// The subject of these cases is a layer's construction: `layerFromEnv` reads the key from the
// `ConfigProvider` while it is built. Each case therefore builds the layer itself, under the
// configuration it sets, and runs the call against the context that build produced.
layer(FetchHttpClient.layer)("StripePayments configuration", (it) => {
  it.effect("fails an empty key with PaymentConfigError", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Layer.build(StripePayments.layer(config({ apiKey: Redacted.make("") }))),
      );
      expect(error).toBeInstanceOf(PaymentConfigError);
    }),
  );

  it.effect("reads the key for layerFromEnv while the layer is built", () =>
    Effect.gen(function* () {
      const { fetch, calls } = stubFetch(() => jsonResponse(200, customer));
      const withKey = Effect.provideService(FetchHttpClient.Fetch, fetch);
      const context = yield* Layer.build(StripePayments.layerFromEnv("BILLING_KEY")).pipe(
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ BILLING_KEY: TEST_KEY }),
        ),
      );
      yield* Customer.retrieve("cus_1").pipe(Effect.provideContext(context), withKey);
      expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
      const errors = yield* Effect.forEach(
        [{}, { STRIPE_API_KEY: "" }],
        (values) =>
          Effect.flip(Layer.build(StripePayments.layerFromEnv())).pipe(
            Effect.provideService(
              ConfigProvider.ConfigProvider,
              ConfigProvider.fromUnknown(values),
            ),
          ),
        { concurrency: 1 },
      );
      expect(errors).toHaveLength(2);
      Array.forEach(errors, (error) => {
        expect(error).toBeInstanceOf(PaymentConfigError);
        expect(error.message).toBe("Environment variable STRIPE_API_KEY is not set");
      });
    }),
  );

  it.effect("maps an unreadable key variable for layerFromEnv to PaymentConfigError", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Layer.build(StripePayments.layerFromEnv())).pipe(
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ STRIPE_API_KEY: { nested: true } }),
        ),
      );
      expect(error).toBeInstanceOf(PaymentConfigError);
    }),
  );
});
