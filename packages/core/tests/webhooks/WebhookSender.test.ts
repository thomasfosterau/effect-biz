/** Integration: the route and the sender, over a stubbed queue and a stubbed `HttpClient`. */
import { describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as BizError from "../../src/BizError.ts";
import * as DomainEvent from "../../src/DomainEvent.ts";
import { patched } from "../../src/internal/crud.ts";
import * as SecretStore from "../../src/SecretStore.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Destination from "../../src/webhooks/Destination.ts";
import * as WebhookDelivery from "../../src/webhooks/WebhookDelivery.ts";
import * as WebhookDeliveryQueue from "../../src/webhooks/WebhookDeliveryQueue.ts";
import * as WebhookEndpoint from "../../src/webhooks/WebhookEndpoint.ts";
import * as WebhookRoute from "../../src/webhooks/WebhookRoute.ts";
import * as WebhookSender from "../../src/webhooks/WebhookSender.ts";
import * as WebhookSignature from "../../src/WebhookSignature.ts";

const tenantId = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ba");
const reference = SecretStore.SecretRef.make("webhook-1");
const start = DateTime.makeUnsafe(0);
const url = "https://hooks.example.com/biz?token=hunter2";
/** No secret of anything: 32 zeros. */
const secret = Redacted.make(`whsec_${Base64.encode(new Uint8Array(32))}`);

const audit = new Audit.AuditFields({
  createdAt: start,
  createdBy: "test",
  updatedAt: start,
  updatedBy: "test",
  version: 1,
  archivedAt: Option.none(),
});

const endpoint = new WebhookEndpoint.WebhookEndpoint({
  id: WebhookEndpoint.WebhookEndpointId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
  url,
  description: "Warehouse",
  types: ["*"],
  status: "enabled",
  enabledAt: start,
  secrets: { current: reference, previous: Option.none() },
  audit,
});

const pending = new WebhookDelivery.WebhookDelivery({
  id: WebhookDelivery.WebhookDeliveryId.make("0190a6e4-1c2d-7abc-8def-0123456789ad"),
  endpointId: endpoint.id,
  eventId: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ae"),
  eventType: "sales.order.confirmed",
  body: '{"number":"SO-1","note":"käse"}',
  status: "pending",
  startedAt: start,
  tries: 0,
  attempts: [],
  nextAttemptAt: Option.some(start),
  settledAt: Option.none(),
  audit,
});

type Answer = (
  request: HttpClientRequest.HttpClientRequest,
) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>;

const answering =
  (body?: string, init?: ResponseInit): Answer =>
  (request) =>
    Effect.sync(() => HttpClientResponse.fromWeb(request, new Response(body, init)));

interface Given {
  readonly answer?: Answer;
  readonly endpoint?: WebhookEndpoint.WebhookEndpoint;
  readonly delivery?: WebhookDelivery.WebhookDelivery;
  readonly secrets?: SecretStore.SecretStore["Service"]["get"];
  readonly addresses?: ReadonlyArray<string>;
  readonly settle?: WebhookDeliveryQueue.WebhookDeliveryQueue["Service"]["settle"];
  readonly options?: WebhookSender.Options;
}

/** Sends one delivery. */
const sending = Effect.fnUntraced(function* (given: Given) {
  const requests = yield* Ref.make<ReadonlyArray<HttpClientRequest.HttpClientRequest>>([]);
  const settled = yield* Ref.make<ReadonlyArray<WebhookDelivery.WebhookDelivery>>([]);
  const claims = yield* Ref.make<ReadonlyArray<WebhookDeliveryQueue.Claim>>([
    { tenantId, delivery: given.delivery ?? pending, endpoint: given.endpoint ?? endpoint },
  ]);
  const services = Context.make(
    WebhookDeliveryQueue.WebhookDeliveryQueue,
    WebhookDeliveryQueue.WebhookDeliveryQueue.of({
      enqueue: () => Effect.void,
      claim: () => Ref.getAndSet(claims, []),
      settle: given.settle ?? ((next) => Ref.update(settled, (earlier) => [...earlier, next])),
      purge: () => Effect.void,
    }),
  ).pipe(
    Context.add(SecretStore.SecretStore, {
      get: given.secrets ?? (() => Effect.succeedSome(secret)),
      put: () => Effect.void,
      delete: () => Effect.void,
    }),
    Context.add(Destination.HostResolver, {
      lookup: () => Effect.succeed(given.addresses ?? ["93.184.215.14"]),
    }),
    Context.add(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.andThen(
          Ref.update(requests, (earlier) => [...earlier, request]),
          (given.answer ?? answering("ok"))(request),
        ),
      ),
    ),
  );
  const sender = yield* Effect.provideContext(WebhookSender.make(given.options), services);
  const report = yield* sender.drain;

  return { report, requests: yield* Ref.get(requests), settled: yield* Ref.get(settled) };
});

/** What came of the one delivery, and of its last attempt. */
const sentOnce = (given: Given) =>
  Effect.flatMap(sending(given), ({ settled, requests }) =>
    Effect.gen(function* () {
      const delivery = yield* Effect.fromOption(Array.head(settled));
      const attempt = yield* Effect.fromOption(Array.last(delivery.attempts));

      return { delivery, attempt, requests };
    }),
  );

/** How long the next attempt is away. */
const waitOf = ({ nextAttemptAt }: WebhookDelivery.WebhookDelivery) =>
  Option.map(nextAttemptAt, (at) => Duration.toSeconds(DateTime.distance(start, at)));

describe("WebhookSender", () => {
  it.effect("posts the event, signed so that a receiver can check it", () =>
    Effect.gen(function* () {
      const { report, requests, settled } = yield* sending({});
      expect(report).toMatchObject({ claimed: 1, delivered: 1 });
      expect(settled.map(({ status, tries }) => [status, tries])).toEqual([["delivered", 1]]);
      const [request] = requests;
      expect(request?.method).toBe("POST");
      expect(request?.headers["content-type"]).toBe("application/cloudevents+json; charset=UTF-8");
      const checked = yield* WebhookSignature.verify({
        headers: request?.headers ?? {},
        body: pending.body,
        secrets: [secret],
      });
      expect(checked.id).toBe(pending.eventId);
      const body = request?.body;
      expect(body?._tag === "Uint8Array" && new TextDecoder().decode(body.body)).toBe(pending.body);
    }),
  );

  it.effect("sends with the client it was built with, and not with its caller's", () =>
    Effect.gen(function* () {
      const { requests } = yield* Effect.provideService(
        sending({}),
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die("the caller's client")),
      );
      expect(requests).toHaveLength(1);
    }),
  );

  it.effect("gives the receiver no trace headers", () =>
    Effect.gen(function* () {
      const { requests } = yield* Effect.withSpan(sending({}), "outer");
      const [headers] = requests.map((request) => request.headers);
      expect(headers).toMatchObject({ "webhook-id": pending.eventId });
      expect(headers).not.toHaveProperty("traceparent");
      expect(headers).not.toHaveProperty("b3");
    }),
  );

  it.effect("does not follow a redirect, which nobody checked", () =>
    Effect.gen(function* () {
      const redirects = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const { attempt, delivery } = yield* sentOnce({
        answer: (request) =>
          Effect.contextWith((context: Context.Context<never>) =>
            Effect.andThen(
              Ref.update(redirects, (seen) => [
                ...seen,
                Option.getOrUndefined(Context.getOption(context, FetchHttpClient.RequestInit))
                  ?.redirect,
              ]),
              answering(undefined, {
                status: 302,
                headers: { location: "http://169.254.169.254/" },
              })(request),
            ),
          ),
      });
      expect(yield* Ref.get(redirects)).toEqual(["manual"]);
      expect(attempt.status).toEqual(Option.some(302));
      expect(delivery.status).toBe("pending");
    }),
  );

  it.effect("tries again later when it gets no 2xx, and keeps the start of the answer", () =>
    Effect.gen(function* () {
      const { attempt, delivery } = yield* sentOnce({
        answer: answering(`a\0b${"x".repeat(5000)}`, { status: 500 }),
      });
      expect(delivery.status).toBe("pending");
      expect(Option.exists(waitOf(delivery), (wait) => wait >= 5 && wait <= 5.5)).toBe(true);
      expect(attempt.response).toEqual(Option.some(`a\u{FFFD}b${"x".repeat(1021)}`));
    }),
  );

  it.effect.each([
    ["in seconds", "3600", 3600],
    ["as a date", "Thu, 01 Jan 1970 02:00:00 GMT", 7200],
    ["for at most a day", "999999", 86_400],
  ] as const)("waits as long as the receiver asks, %s", ([, header, seconds]) =>
    Effect.gen(function* () {
      const { delivery } = yield* sentOnce({
        answer: answering(undefined, { status: 429, headers: { "retry-after": header } }),
      });
      expect(waitOf(delivery)).toEqual(Option.some(seconds));
    }),
  );

  it.effect("gives up at once on a receiver that is gone", () =>
    Effect.gen(function* () {
      const { delivery } = yield* sentOnce({ answer: answering(undefined, { status: 410 }) });
      expect(delivery.status).toBe("failed");
      expect(WebhookDelivery.verdictOf(delivery)).toEqual(Option.some("gone"));
    }),
  );

  it.effect("says when no answer came in time, and when the connection failed", () =>
    Effect.gen(function* () {
      const isAsked = yield* Deferred.make<void>();
      const slow = yield* Effect.forkChild(
        sentOnce({
          answer: () => Effect.andThen(Deferred.succeed(isAsked, undefined), Effect.never),
          options: { timeout: "10 seconds" },
        }),
      );
      yield* Deferred.await(isAsked);
      yield* TestClock.adjust("10 seconds");
      const { attempt } = yield* Fiber.join(slow);
      expect([attempt.failure, attempt.millis]).toEqual([Option.some("timeout"), 10_000]);

      const broken = yield* sentOnce({
        answer: (request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request }),
            }),
          ),
      });
      expect(broken.attempt.failure).toEqual(Option.some("connection"));
    }),
  );

  it.effect("sends nothing to an address that is not public now", () =>
    Effect.gen(function* () {
      const { attempt, requests } = yield* sentOnce({ addresses: ["93.184.215.14", "10.0.0.5"] });
      expect(requests).toEqual([]);
      expect(attempt.failure).toEqual(Option.some("address-refused"));
    }),
  );

  it.effect("sends nothing unsigned", () =>
    Effect.gen(function* () {
      const { attempt, requests } = yield* sentOnce({ secrets: () => Effect.succeedNone });
      expect(requests).toEqual([]);
      expect(attempt.failure).toEqual(Option.some("secret-missing"));
    }),
  );

  it.effect("counts no attempt when the store of secrets can't be reached", () =>
    Effect.gen(function* () {
      const { report, requests, settled } = yield* sending({
        secrets: () => Effect.fail(new BizError.Unavailable({ service: "vault" })),
      });
      expect([requests, settled]).toEqual([[], []]);
      expect(report).toMatchObject({ claimed: 1, unsettled: 1 });
    }),
  );

  it.effect("goes on past a secret that can't be read at all", () =>
    Effect.gen(function* () {
      const { report, requests } = yield* sending({ secrets: () => Effect.die("not decrypted") });
      expect(requests).toEqual([]);
      expect(report).toMatchObject({ claimed: 1, unsettled: 1 });
    }),
  );

  it.effect("goes on when an outcome could not be stored", () =>
    Effect.gen(function* () {
      const { report } = yield* sending({
        settle: () => Effect.fail(new BizError.Unavailable({ service: "database" })),
      });
      expect(report).toMatchObject({ claimed: 1, delivered: 0, unsettled: 1 });
    }),
  );

  it.effect("cancels what waited for an endpoint that was turned off, or off and on", () =>
    Effect.gen(function* () {
      const off = new WebhookEndpoint.WebhookEndpoint(patched(endpoint, { status: "disabled" }));
      const again = new WebhookEndpoint.WebhookEndpoint(
        patched(endpoint, { enabledAt: DateTime.makeUnsafe(1) }),
      );
      const ended = yield* Effect.forEach([off, again], (each) => sending({ endpoint: each }), {
        concurrency: 1,
      });
      expect(ended.flatMap(({ requests }) => requests)).toEqual([]);
      expect(ended.flatMap(({ settled }) => settled.map(({ status }) => status))).toEqual([
        "cancelled",
        "cancelled",
      ]);
    }),
  );
});

describe("WebhookDelivery", () => {
  it("is tried ten times over about three days, and then given up", () => {
    const attempt = {
      at: start,
      millis: 1,
      status: Option.some(503),
      failure: Option.none(),
      response: Option.none(),
    };
    const retries = Array.scan(
      Array.range(1, 10),
      { delivery: pending, now: start },
      ({ delivery, now }) => {
        const next = WebhookDelivery.attempted(
          delivery,
          { attempt, retryAfter: Option.none(), jitter: 0 },
          now,
        );
        return { delivery: next, now: Option.getOrElse(next.nextAttemptAt, () => now) };
      },
    );
    expect(retries.map(({ delivery }) => delivery.status)).toEqual([
      ...Array.replicate("pending", 10),
      "failed",
    ]);
    const last = Array.lastNonEmpty(retries);
    expect(Duration.toHours(DateTime.distance(start, last.now))).toBeCloseTo(75.6, 1);
    expect(WebhookDelivery.verdictOf(last.delivery)).toEqual(Option.some("failing"));
  });
});

describe("WebhookRoute", () => {
  const Confirmed = DomainEvent.make(
    "sales.order.confirmed",
    Schema.Struct({ number: Schema.String }),
  );

  const envelopeFor = (tenant: Tenancy.TenantId) =>
    new DomainEvent.Envelope({
      eventId: pending.eventId,
      type: Confirmed.type,
      version: 1,
      tenantId: tenant,
      companyId: Option.none(),
      aggregate: new DomainEvent.AggregateRef({ kind: "SalesOrder", id: "o-1", version: 1 }),
      occurredAt: start,
      actor: new DomainEvent.ActorRef({ kind: "user", id: "ana" }),
      correlationId: "c-1",
      causationId: Option.none(),
      payload: { number: "SO-1" },
    });

  it.effect("queues each tenant's events as it, and fails those alone that were not", () =>
    Effect.gen(function* () {
      const queued = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const route = yield* WebhookRoute.make({ events: [Confirmed] }).pipe(
        Effect.provideService(WebhookDeliveryQueue.WebhookDeliveryQueue, {
          enqueue: (messages) =>
            Effect.flatMap(Tenancy.currentTenant, (tenant) =>
              tenant === other
                ? Effect.fail(new BizError.Unavailable({ service: "database" }))
                : Ref.update(queued, (earlier) => [
                    ...earlier,
                    ...messages.map(({ type, body }) => [
                      tenant,
                      type,
                      body.includes('"type":"sales.order.confirmed.v1"'),
                    ]),
                  ]),
            ),
          claim: () => Effect.succeed([]),
          settle: () => Effect.void,
          purge: () => Effect.void,
        }),
      );
      const answers = yield* (
        route.handleAll?.([envelopeFor(other), envelopeFor(tenantId)]) ?? Effect.succeed([])
      );
      expect(answers.map(Result.isSuccess)).toEqual([false, true]);
      expect(yield* Ref.get(queued)).toEqual([[tenantId, "sales.order.confirmed", true]]);
    }),
  );
});
