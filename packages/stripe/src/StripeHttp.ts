/**
 * The Stripe client every resource module and capability layer runs on:
 * Distilled's operations over `effect/http`, with `Stripe-Version` pinned,
 * the SDK's retry policy, per-attempt timeouts, redirects refused and every
 * failure mapped onto {@link PaymentsError}. See
 * `docs/stripe/runtime.md` and `configuration.md`.
 *
 * @module
 */

import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Random from "effect/Random";
import * as Redacted from "effect/Redacted";
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientRequest } from "effect/http";
import { ResponseValidation } from "@distilled.cloud/core/response-validation";
import { Credentials, type Config as StripeCredentials } from "@distilled.cloud/stripe/Credentials";
import { Retry } from "@distilled.cloud/stripe/Retry";
import {
  IdempotencyKey,
  PaymentConfigError,
  type PaymentsError,
  PaymentsUnavailable,
} from "@thomasfosterau/effect-biz/Payments";
import {
  isOk,
  type ObservedResponse,
  observeResponses,
  omitUndefined,
  rejectedError,
  stringField,
} from "@thomasfosterau/effect-biz/PaymentsInternal";
import { DISTILLED_API_VERSION } from "./internal/apiVersion.js";
import {
  bareFailure,
  classifyResponse,
  PROVIDER,
  retryAfterOf,
  toPaymentsError,
} from "./internal/error.js";
import { deleteParamsToQuery } from "./internal/deleteQuery.js";
import { checkOptions } from "./internal/options.js";
import { v2RequestPolicy } from "./internal/v2Request.js";

export { DISTILLED_API_VERSION };

const DEFAULT_BASE_URL = "https://api.stripe.com";
const DEFAULT_UPLOADS_BASE_URL = "https://files.stripe.com";
/** The SDK's defaults: two retries, an 80 s timeout per attempt. */
const DEFAULT_MAX_NETWORK_RETRIES = 2;
const DEFAULT_TIMEOUT: Duration.Input = "80 seconds";
/** The SDK's backoff bounds, in seconds. */
const INITIAL_RETRY_DELAY_S = 0.5;
const MAX_RETRY_DELAY_S = 5;
const MAX_RETRY_AFTER_S = 60;

/** Configuration for the client. */
export interface StripeHttpConfig {
  /** The secret (or restricted) API key, `sk_…` / `rk_…`. */
  readonly apiKey: Redacted.Redacted;
  /** The `Stripe-Version` to pin. Defaults to {@link DISTILLED_API_VERSION}. */
  readonly apiVersion?: string;
  /** Retries after a retryable failure. Defaults to 2, as in the SDK. */
  readonly maxNetworkRetries?: number;
  /** Per-attempt timeout: `"30 seconds"`, or a number of milliseconds. Defaults to 80 seconds, as in the SDK. */
  readonly timeout?: Duration.Input;
  /** A connected account to act as on every call (`Stripe-Account`). */
  readonly stripeAccount?: string;
  /** Override the API origin (e.g. a `stripe-mock` server). */
  readonly baseUrl?: string;
  /** Override the file-uploads origin (`File.create`). Defaults to `https://files.stripe.com`. */
  readonly uploadsBaseUrl?: string;
}

/**
 * Per-call options for one Stripe request, the trailing argument of every
 * resource-module operation (the `stripe` SDK's `RequestOptions`, narrowed to
 * the three a payments program needs).
 */
export interface RequestOptions {
  /**
   * An `Idempotency-Key` for a `POST`: make one logical write safe to repeat.
   * Create it once, before the first attempt, and pass the same value on
   * every retry of that write; a fresh key per attempt defeats the
   * deduplication. It is sent on whatever method you pass it to; Stripe is
   * understood to ignore it on a `GET` and `DELETE` (unverified). An
   * empty key, like an empty `stripeAccount` or `apiVersion`, fails with
   * `PaymentInvalidRequestError` before anything is sent. Without one, a
   * `POST` or a `/v2` `DELETE` that may be retried by the client gets a
   * generated key shared by all of its attempts (which covers the client's
   * retries only, never a caller's). The client sends the value verbatim; Stripe accepts up to 255
   * characters (unverified) and rejects the same key reused with
   * different parameters.
   */
  readonly idempotencyKey?: string;
  /** A connected account to act as (`Stripe-Account`), overriding the configured one. */
  readonly stripeAccount?: string;
  /**
   * The `Stripe-Version` of this one call, overriding the configured one (and
   * {@link DISTILLED_API_VERSION}). Distilled's types describe the default
   * version: a response at another is typed, but not shaped, by them.
   */
  readonly apiVersion?: string;
}

/** What {@link StripeHttp.call} takes beside the operation: {@link RequestOptions}, and the origin. */
export interface CallOptions extends RequestOptions {
  /** Send the request to the file-uploads origin (`POST /v1/files`). */
  readonly upload?: boolean;
}

/**
 * An operation's HTTP method. A `POST` (or a `DELETE` to a `/v2` path) sent
 * without a caller's key gets a generated one when it may be retried, so its
 * attempts are one write.
 */
export type Method = "GET" | "POST" | "DELETE";

/**
 * One Distilled operation, as the generated `@distilled.cloud/stripe/stripe`
 * module exports it: an input in, an `Effect` needing Distilled's
 * `Credentials` and an `HttpClient` out.
 */
export type Operation<I, O, E> = (
  input: I,
) => Effect.Effect<O, E, Credentials | HttpClient.HttpClient>;

/**
 * The client the resource modules and capability layers run on. `call` runs
 * one Distilled operation under the request policy above and resolves to the
 * response JSON as Distilled read it, **unchecked**, with the members it marks
 * sensitive (a `client_secret`) wrapped in `Redacted`: Distilled validates
 * nothing in lenient mode, so a capability layer decodes the fields it maps,
 * and a resource module returns it typed as Distilled's output. Tests can
 * provide a fake {@link StripeHttp.call}.
 */
export class StripeHttp extends Context.Service<
  StripeHttp,
  {
    readonly call: <I, O, E>(
      method: Method,
      operation: Operation<I, O, E>,
      input: I,
      options?: CallOptions,
    ) => Effect.Effect<unknown, PaymentsError>;
  }
>()("@effect-biz/stripe/StripeHttp") {}

/** What one attempt saw of the response, read before Distilled reads it. */
type Observed = ObservedResponse;

/** One attempt's outcome, before it is judged. */
type Outcome = Data.TaggedEnum<{
  /** A 2xx with a JSON body, as Distilled read it: its secrets are `Redacted`. */
  Success: { readonly body: unknown };
  /** A response that decides the outcome: a non-2xx, or a 2xx that is not JSON. */
  Response: Observed;
  /** No response: a connection failure or a timeout. */
  Transport: { readonly message: string; readonly cause: unknown };
  /** A Distilled failure with no non-2xx response behind it. */
  Rejected: { readonly error: unknown };
}>;
const Outcome = /* @__PURE__ */ Data.taggedEnum<Outcome>();

/** Distilled's retries, switched off: this client retries on its own policy. */
const NO_RETRY = { while: () => false };

/**
 * The SDK's retry rule for a response: as the `Stripe-Should-Retry` header
 * says, and without one on a `409` or a `5xx`.
 */
const isRetryableResponse = ({ status, headers }: Observed): boolean => {
  if (isOk(status)) return false;
  const advice = headers["stripe-should-retry"];
  return advice === undefined ? status === 409 || status >= 500 : advice === "true";
};

/** The SDK's retry rule: always after a connection failure, else by the response. */
const isRetryable: (outcome: Outcome) => boolean = /* @__PURE__ */ Outcome.$match({
  Success: () => false,
  Response: isRetryableResponse,
  Transport: () => true,
  Rejected: () => false,
});

/** The `Retry-After` an outcome's response asked for, in seconds. */
const retryAfterOfOutcome = (outcome: Outcome): Option.Option<number> =>
  Outcome.$is("Response")(outcome)
    ? retryAfterOf(Record.get(outcome.headers, "retry-after"))
    : Option.none();

/**
 * The SDK's backoff before retry `retries + 1`: exponential from 0.5 s,
 * capped at 5 s, jittered into its upper half, never below 0.5 s, and never
 * shorter than a reasonable (≤ 60 s) `Retry-After`.
 */
const backoff = (retries: number, retryAfter: Option.Option<number>): Effect.Effect<void> =>
  Effect.flatMap(Random.next, (jitter) => {
    const exponential = Math.min(INITIAL_RETRY_DELAY_S * 2 ** (retries - 1), MAX_RETRY_DELAY_S);
    const jittered = Math.max(INITIAL_RETRY_DELAY_S, exponential * 0.5 * (1 + jitter));
    const seconds = Option.match(
      Option.filter(retryAfter, (asked) => asked <= MAX_RETRY_AFTER_S),
      {
        onNone: () => jittered,
        onSome: (asked) => Math.max(jittered, asked),
      },
    );
    return Effect.sleep(Duration.millis(seconds * 1000));
  });

/**
 * A Distilled failure as an outcome. An `HttpClientError` means no response
 * arrived; its `cause` is kept, never the request, whose headers carry the key.
 */
const failureOf = (cause: unknown): Outcome => {
  if (!HttpClientError.isHttpClientError(cause)) return Outcome.Rejected({ error: cause });
  const { reason } = cause;
  const reasonCause = "cause" in reason ? reason.cause : undefined;
  return Outcome.Transport({
    message: stringField(reason, "description").pipe(
      Option.orElse(() => stringField(reasonCause, "message")),
      Option.getOrElse(() => reason._tag),
    ),
    cause: reasonCause,
  });
};

/**
 * The outcome of one attempt. A response, once seen, decides it whatever
 * Distilled made of it: a non-2xx is classified from its status, headers and
 * body, and a 2xx whose body is not JSON fails as one. A 2xx with a JSON body
 * is what Distilled made of it (`result`): a success, its own failure, or a
 * timeout.
 */
const judge = (result: Outcome, observed: Option.Option<Observed>): Outcome =>
  Option.match(observed, {
    onNone: () =>
      Outcome.$is("Success")(result)
        ? Outcome.Transport({ message: "no response was observed", cause: undefined })
        : result,
    onSome: (response) =>
      // A 2xx without a JSON body decides it whether Distilled succeeded or,
      // from 1.0.0-rc.18, failed with its own `StripeParseError`.
      isOk(response.status)
        ? Option.match(response.body, {
            onNone: () => Outcome.Response(response),
            onSome: () => result,
          })
        : Outcome.Response(response),
  });

/** A response that decides an outcome, as a neutral error. */
const responseError = ({ status, headers, body }: Observed): PaymentsError =>
  isOk(status)
    ? toPaymentsError({
        ...bareFailure("StripeAPIError", "Invalid JSON received from the Stripe API"),
        statusCode: Option.some(status),
      })
    : toPaymentsError(classifyResponse(status, Record.get(headers, "retry-after"), body));

/**
 * The message and code of a Distilled failure with no response behind it
 * that carries neither, mapped by `rejectedError` to a neutral error named by
 * its tag.
 */
const REJECTED = { message: "The Stripe request failed", code: "StripeUnknownError" };

/** Judge a final outcome, after `retries` retries: the JSON of a 2xx, or a neutral error. */
const settle = (outcome: Outcome, retries: number): Effect.Effect<unknown, PaymentsError> =>
  Outcome.$match(outcome, {
    Success: ({ body }) => Effect.succeed(body),
    Response: (response) => Effect.fail(responseError(response)),
    Transport: ({ message, cause }) =>
      Effect.fail(
        toPaymentsError({
          ...bareFailure(
            "StripeConnectionError",
            `An error occurred with our connection to Stripe (${message}).${
              retries > 0 ? ` Request was retried ${retries} times.` : ""
            }`,
          ),
          raw: cause,
        }),
      ),
    Rejected: ({ error }) => Effect.fail(rejectedError(error, PROVIDER, REJECTED)),
  });

/** The client's credentials and request policy. */
interface MakeOptions extends Omit<StripeHttpConfig, "apiKey" | "baseUrl"> {
  /** The key and API origin, resolved on every call; may fail (`PaymentsUnavailable`). */
  readonly credentials: Effect.Effect<StripeCredentials, PaymentsError>;
}

/**
 * A request with the headers of `options`, in place of Distilled's own. It
 * gives every write without an `idempotencyKey` a new one each time the
 * operation runs, so each attempt here would be another write: that key goes,
 * whether or not `options` has one.
 */
const withRequestOptions =
  ({ apiVersion, idempotencyKey, stripeAccount }: RequestOptions) =>
  (request: HttpClientRequest.HttpClientRequest): HttpClientRequest.HttpClientRequest =>
    HttpClientRequest.setHeaders(
      HttpClientRequest.removeHeader(request, "Idempotency-Key"),
      omitUndefined({
        "Idempotency-Key": idempotencyKey,
        "Stripe-Account": stripeAccount,
        "Stripe-Version": apiVersion,
      }),
    );

/** Build the client over the `HttpClient` in context. */
const makeWith = (
  options: MakeOptions,
): Effect.Effect<StripeHttp["Service"], never, HttpClient.HttpClient> =>
  Effect.map(HttpClient.HttpClient, (http) => {
    const apiVersion = options.apiVersion || DISTILLED_API_VERSION;
    const uploadsBaseUrl = options.uploadsBaseUrl ?? DEFAULT_UPLOADS_BASE_URL;
    const maxRetries = Math.max(0, options.maxNetworkRetries ?? DEFAULT_MAX_NETWORK_RETRIES);
    const timeout = Duration.fromInputUnsafe(options.timeout ?? DEFAULT_TIMEOUT);
    const timedOut = Outcome.Transport({
      message: `request timed out after ${Duration.toMillis(timeout)} ms`,
      cause: undefined,
    });

    /**
     * One attempt of `operation`, reduced to an {@link Outcome}; fails only by
     * defect. `generatedKey` is the call's key for a `/v2` `DELETE`.
     */
    const attempt = <I, O, E>(
      operation: Operation<I, O, E>,
      input: I,
      requestOptions: RequestOptions,
      credentials: StripeCredentials,
      generatedKey?: string,
    ): Effect.Effect<Outcome> =>
      Effect.gen(function* () {
        const v2 = v2RequestPolicy(credentials.apiBaseUrl, generatedKey);
        // Keep what the classification needs of the response, read before
        // Distilled reads it.
        const watched = yield* observeResponses(
          HttpClient.mapRequest(http, (request) =>
            v2(withRequestOptions(requestOptions)(deleteParamsToQuery(request))),
          ),
        );
        const init = yield* Effect.serviceOption(FetchHttpClient.RequestInit);
        const result = yield* operation(input).pipe(
          // Every typed failure becomes an outcome to judge; defects stay
          // defects.
          Effect.match({
            onSuccess: (body): Outcome => Outcome.Success({ body }),
            onFailure: failureOf,
          }),
          Effect.provideService(Credentials, Effect.succeed(credentials)),
          Effect.provideService(HttpClient.HttpClient, watched.client),
          Effect.provideService(Retry, NO_RETRY),
          Effect.provideService(ResponseValidation, "lenient"),
          Effect.provideService(FetchHttpClient.RequestInit, {
            ...Option.getOrElse(init, () => ({})),
            redirect: "error",
          }),
          Effect.timeoutOption(timeout),
          Effect.map(Option.getOrElse(() => timedOut)),
        );

        return judge(result, yield* watched.last);
      });

    const run = (
      once: Effect.Effect<Outcome>,
      retries: number,
    ): Effect.Effect<unknown, PaymentsError> =>
      Effect.flatMap(once, (outcome) =>
        retries < maxRetries && isRetryable(outcome)
          ? Effect.andThen(backoff(retries, retryAfterOfOutcome(outcome)), run(once, retries + 1))
          : settle(outcome, retries),
      );

    const call = Effect.fn("StripeHttp.call")(function* <I, O, E>(
      method: Method,
      operation: Operation<I, O, E>,
      input: I,
      callOptions: CallOptions = {},
    ) {
      const stripeAccount = callOptions.stripeAccount ?? options.stripeAccount;
      yield* checkOptions(
        omitUndefined({
          idempotencyKey: callOptions.idempotencyKey,
          stripeAccount,
          apiVersion: callOptions.apiVersion,
        }),
      );
      const resolved = yield* options.credentials;
      const credentials = callOptions.upload
        ? { ...resolved, apiBaseUrl: uploadsBaseUrl }
        : resolved;
      // One key for every attempt of a retryable write: a `POST`'s goes out
      // as a request option; a `DELETE`'s only on a `/v2` path, which the
      // request's URL tells (`v2RequestPolicy`), as in the SDK.
      const generated =
        method !== "GET" && maxRetries > 0
          ? `effect-payments-retry-${yield* IdempotencyKey.generate}`
          : undefined;
      const requestOptions: RequestOptions = omitUndefined({
        apiVersion: callOptions.apiVersion ?? apiVersion,
        idempotencyKey: callOptions.idempotencyKey ?? (method === "POST" ? generated : undefined),
        stripeAccount,
      });
      return yield* run(attempt(operation, input, requestOptions, credentials, generated), 0);
    });

    return StripeHttp.of({ call });
  });

/**
 * The client over Distilled's `Credentials` in context, at the default
 * request policy ({@link DISTILLED_API_VERSION}, two retries, 80 s per
 * attempt). The capability layers (`StripePayments.customersLayer`, …) are
 * built over this.
 */
export const layerFromContext: Layer.Layer<StripeHttp, never, Credentials | HttpClient.HttpClient> =
  /* @__PURE__ */ Layer.effect(
    StripeHttp,
    /* @__PURE__ */ Effect.flatMap(Credentials, (credentials) =>
      makeWith({
        credentials,
      }),
    ),
  );

/** The credentials a configuration names. */
const credentialsOf = (apiKey: Redacted.Redacted, baseUrl?: string): StripeCredentials => ({
  apiKey,
  apiBaseUrl: baseUrl ?? DEFAULT_BASE_URL,
});

/**
 * Build the client from configuration. Fails with {@link PaymentConfigError}
 * when the key is empty.
 */
export const make = (
  config: StripeHttpConfig,
): Effect.Effect<StripeHttp["Service"], PaymentConfigError, HttpClient.HttpClient> =>
  Redacted.value(config.apiKey) === ""
    ? Effect.fail(new PaymentConfigError({ message: "Stripe API key is required" }))
    : makeWith({
        ...config,
        credentials: Effect.succeed(credentialsOf(config.apiKey, config.baseUrl)),
      });

/**
 * The client from configuration, as a layer. Requires an `HttpClient`:
 * provide `FetchHttpClient.layer` (Workers, browsers, Node ≥ 18).
 */
export const layer = (
  config: StripeHttpConfig,
): Layer.Layer<StripeHttp, PaymentConfigError, HttpClient.HttpClient> =>
  Layer.effect(StripeHttp, make(config));

/**
 * The client with its key read from a configuration variable (through the
 * current `ConfigProvider`, which defaults to the process environment) while
 * the layer is built, at the default request policy. Fails with
 * {@link PaymentConfigError} when it is absent or empty.
 */
export const layerFromEnv = (
  envVar: string = "STRIPE_API_KEY",
): Layer.Layer<StripeHttp, PaymentConfigError, HttpClient.HttpClient> =>
  Layer.effect(
    StripeHttp,
    Effect.gen(function* () {
      const apiKey = yield* Config.Redacted(envVar).pipe(
        Config.withDefault(Redacted.make("")),
        Effect.catchTag("ConfigError", (error) =>
          Effect.fail(new PaymentConfigError({ message: error.message })),
        ),
      );
      if (Redacted.value(apiKey) === "") {
        return yield* new PaymentConfigError({
          message: `Environment variable ${envVar} is not set`,
        });
      }
      return yield* make({ apiKey });
    }),
  ).pipe(Layer.withSpan("StripeHttp.layerFromEnv"));

/** Options for {@link layerConfig}. */
export interface LayerConfigOptions extends Omit<StripeHttpConfig, "apiKey"> {
  /**
   * The configuration variable the key is read from, at call time. Defaults
   * to `STRIPE_API_KEY`, as in {@link layerFromEnv}.
   */
  readonly envVar?: string;
}

/**
 * Read the key from one `ConfigProvider`: `None` when it is absent, empty or
 * unreadable. An unreadable value is logged at debug level (the variable's
 * name only, never its value) and then treated as absent.
 */
const readKey = (
  envVar: string,
  provider: ConfigProvider.ConfigProvider,
): Effect.Effect<Option.Option<Redacted.Redacted>> =>
  Config.Redacted(envVar)
    .pipe(Config.option)
    .parse(provider)
    .pipe(
      Effect.map(Option.filter((key) => Redacted.value(key) !== "")),
      Effect.catchTag("ConfigError", () =>
        Effect.as(
          Effect.logDebug(`Stripe key ${envVar} could not be read; treating it as not set`),
          Option.none(),
        ),
      ),
    );

/**
 * The client in the "not configured ≡ down" posture: the key is read from a
 * configuration variable on EVERY call, never while the layer is built.
 * Building it therefore cannot fail — an application without Stripe
 * configured still starts — and a call made while the variable is absent,
 * empty or unreadable fails with {@link PaymentsUnavailable} before anything
 * is sent, the same failure a Stripe outage looks like to the program.
 *
 * **Which `ConfigProvider`.** Each call reads the calling fiber's
 * `ConfigProvider` first (so a per-request provider, or one the runtime
 * carries, wins); when the key is not there, it falls back to the
 * `ConfigProvider` the layer was built under. A provider attached to the
 * layer itself (`layerConfig().pipe(Layer.provide(ConfigProvider.layer(…)))`)
 * is therefore honoured, as it is for {@link layerFromEnv}.
 */
export const layerConfig = ({
  envVar = "STRIPE_API_KEY",
  ...options
}: LayerConfigOptions = {}): Layer.Layer<StripeHttp, never, HttpClient.HttpClient> =>
  Layer.effect(
    StripeHttp,
    Effect.gen(function* () {
      const builtUnder = yield* ConfigProvider.ConfigProvider;
      const unavailable = Effect.failSync(
        () =>
          new PaymentsUnavailable({
            message: `Stripe is not configured in this environment (${envVar} is not set or is empty)`,
            provider: Option.some(PROVIDER),
          }),
      );
      const credentials = Effect.flatMap(ConfigProvider.ConfigProvider, (caller) =>
        readKey(envVar, caller).pipe(
          Effect.filterOrElse(
            (key) => Option.isSome(key) || caller === builtUnder,
            () => readKey(envVar, builtUnder),
          ),
        ),
      ).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => unavailable,
            onSome: (apiKey) => Effect.succeed(credentialsOf(apiKey, options.baseUrl)),
          }),
        ),
      );
      return yield* makeWith({ ...options, credentials });
    }),
  );
