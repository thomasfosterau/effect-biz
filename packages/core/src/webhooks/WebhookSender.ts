/**
 * Sends webhooks: it takes the deliveries that are due from the queue, posts
 * each to its endpoint, signed, and stores how that went.
 *
 * Each delivery is sent at least once: one whose outcome could not be stored
 * is sent again. Deliveries come in no certain order.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Actor from "../Actor.js";
import type * as BizError from "../BizError.js";
import * as CloudEvent from "../CloudEvent.js";
import * as SecretStore from "../SecretStore.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as WebhookSignature from "../WebhookSignature.js";
import * as Destination from "./Destination.js";
import { NAME } from "./internal/relay.js";
import * as WebhookDelivery from "./WebhookDelivery.js";
import * as WebhookDeliveryQueue from "./WebhookDeliveryQueue.js";
import * as WebhookEndpoint from "./WebhookEndpoint.js";

/** How a sender works. */
export interface Options {
  /** How many deliveries it sends at once. Default 20. */
  readonly concurrency?: number;
  /** How long a receiver has to answer. Default 15 seconds. */
  readonly timeout?: Duration.Input;
  /** How long {@link layer}'s relay waits once nothing is due. Default 1 second. */
  readonly pollInterval?: Duration.Input;
}

/** What a round (or a drain) did: how many deliveries it took, and how each ended. */
export interface Report {
  /** Deliveries taken from the queue. */
  readonly claimed: number;
  /** Delivered. */
  readonly delivered: number;
  /** Failed, and to be tried again. */
  readonly retried: number;
  /** Failed for good. */
  readonly failed: number;
  /** Not sent, as the endpoint is off. */
  readonly cancelled: number;
  /** Left as they were, and due again soon: a store could not be reached, or another sender was quicker. */
  readonly unsettled: number;
}

/** The sender's operations: one round, or rounds until nothing is due. */
export class WebhookSender extends Context.Service<
  WebhookSender,
  {
    /** Takes one batch of due deliveries and sends it. */
    readonly runOnce: Effect.Effect<Report, BizError.Unavailable>;
    /** Runs rounds until nothing is due; the sum of their reports. */
    readonly drain: Effect.Effect<Report, BizError.Unavailable>;
  }
>()("@effect-biz/webhooks/WebhookSender/WebhookSender") {}

/** What a sender needs: the queue, the host's secrets and resolver, and a client that sends. */
export type Requirements =
  | WebhookDeliveryQueue.WebhookDeliveryQueue
  | SecretStore.SecretStore
  | Destination.HostResolver
  | HttpClient.HttpClient;

type Outcome = Exclude<keyof Report, "claimed">;

const outcomes: ReadonlyArray<Outcome> = [
  "delivered",
  "retried",
  "failed",
  "cancelled",
  "unsettled",
];

const none: Report = {
  claimed: 0,
  delivered: 0,
  retried: 0,
  failed: 0,
  cancelled: 0,
  unsettled: 0,
};

const reportOf = (ended: ReadonlyArray<Outcome>): Report =>
  Array.reduce(outcomes, { ...none, claimed: ended.length }, (report, outcome): Report => ({
    ...report,
    [outcome]: Array.filter(ended, (each) => each === outcome).length,
  }));

const sum = (left: Report, right: Report): Report =>
  Array.reduce(
    outcomes,
    { ...none, claimed: left.claimed + right.claimed },
    (report, outcome): Report => ({ ...report, [outcome]: left[outcome] + right[outcome] }),
  );

/** Deliveries by how each ended: never by tenant or endpoint, which are unbounded. */
const deliveries = /* @__PURE__ */ Metric.counter("effect_biz_webhook_deliveries", {
  description: "Webhook deliveries taken from the queue, by how each ended",
  incremental: true,
});

/** How an attempt went, but for when it was and how long it took. */
interface Answer extends Pick<WebhookDelivery.Attempt, "status" | "failure" | "response"> {
  readonly retryAfter: Option.Option<Duration.Duration>;
}

const unanswered = (failure: WebhookDelivery.Failure): Answer => ({
  status: Option.none(),
  failure: Option.some(failure),
  response: Option.none(),
  retryAfter: Option.none(),
});

/** How long after the status the start of the body may take. */
const BODY_TIMEOUT = Duration.seconds(5);

/**
 * The start of the answer's body, and no more of it is read. One that fails
 * or is slow is left out: the status is the answer.
 */
const startOf = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(
    Stream.mapAccum(
      () => WebhookDelivery.RESPONSE_BYTES,
      (left, bytes: Uint8Array) => [
        left - bytes.length,
        [{ bytes: bytes.subarray(0, Math.max(0, left)), isLast: bytes.length >= left }],
      ],
    ),
    Stream.takeUntil(({ isLast }) => isLast),
    Stream.map(({ bytes }) => bytes),
    Stream.decodeText,
    Stream.runFold(
      () => "",
      (text, more) => text + more,
    ),
    Effect.timeout(BODY_TIMEOUT),
    Effect.option,
    // Postgres can't store a NUL in text.
    Effect.map(Option.map((text) => text.replaceAll("\0", "\u{FFFD}"))),
    Effect.map(Option.filter((text) => text !== "")),
  );

/** How long a `retry-after` header asks for: a number of seconds, or a date. */
const retryAfterOf = (headers: Headers.Headers, now: DateTime.Utc) =>
  Option.flatMap(Headers.get(headers, "retry-after"), (value) =>
    /^\d{1,9}$/u.test(value)
      ? Option.some(Duration.seconds(Number(value)))
      : Option.map(DateTime.make(value), (at) => DateTime.distance(now, at)),
  );

/** Posts a webhook, which a redirect doesn't take elsewhere. */
const post = Effect.fnUntraced(
  function* (url: URL, body: string, signed: Headers.Input, timeout: Duration.Input) {
    const response = yield* HttpClient.execute(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.setHeaders(signed),
        HttpClientRequest.bodyText(body, CloudEvent.contentType),
      ),
    ).pipe(
      // A client that refuses statuses fails with the answer in the error.
      Effect.catch((error) =>
        Effect.fromOption(Option.fromUndefinedOr(error.response), () => error),
      ),
      Effect.timeout(timeout),
    );

    return {
      status: Option.some(response.status),
      failure: Option.none(),
      response: yield* startOf(response),
      retryAfter: retryAfterOf(response.headers, yield* DateTime.now),
    } satisfies Answer;
  },
  Effect.catchTags({
    TimeoutError: () => Effect.succeed(unanswered("timeout")),
    HttpClientError: () => Effect.succeed(unanswered("connection")),
  }),
  // The receiver is another party: it gets no trace headers, and no span has its URL.
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  // `fetch` would follow a redirect by itself, to an address that nobody checked.
  Effect.updateContext((context: Context.Context<HttpClient.HttpClient>) =>
    Context.add(context, FetchHttpClient.RequestInit, {
      ...Option.getOrElse(Context.getOption(context, FetchHttpClient.RequestInit), () => ({})),
      redirect: "manual",
    }),
  ),
);

/** Sends a delivery once. A store of secrets that can't be reached is no fault of the receiver. */
const send = Effect.fnUntraced(function* (
  { delivery, endpoint }: WebhookDeliveryQueue.Claim,
  timeout: Duration.Input,
) {
  const url = yield* Destination.check(endpoint.url).pipe(Effect.timeout(timeout), Effect.option);
  if (Option.isNone(url)) return unanswered("address-refused");
  const store = yield* SecretStore.SecretStore;
  const secrets = Array.getSomes(
    yield* Effect.forEach(
      WebhookEndpoint.signingAt(endpoint.secrets, yield* DateTime.now),
      store.get,
      { concurrency: 1 },
    ),
  );
  if (!Array.isReadonlyArrayNonEmpty(secrets)) return unanswered("secret-missing");
  const { eventId, body } = delivery;
  const signed = yield* Effect.orDie(WebhookSignature.sign({ id: eventId, body, secrets }));

  return yield* post(url.value, body, signed, timeout);
});

/** A delivery as it is after one more attempt. */
const attempt = Effect.fnUntraced(function* (
  claim: WebhookDeliveryQueue.Claim,
  timeout: Duration.Input,
) {
  const at = yield* DateTime.now;
  const [took, { retryAfter, ...answer }] = yield* Effect.timed(send(claim, timeout));
  const millis = Math.round(Duration.toMillis(took));

  return WebhookDelivery.attempted(
    claim.delivery,
    { attempt: { at, millis, ...answer }, retryAfter, jitter: yield* Random.next },
    yield* DateTime.now,
  );
});

const outcomeOf = ({ status }: WebhookDelivery.WebhookDelivery): Outcome =>
  status === "pending" ? "retried" : status;

/**
 * A sender with no relay of its own: call `runOnce` or `drain`, as a cron
 * does. Run as many as you like over one queue.
 *
 * Give it an `HttpClient` that neither retries nor follows redirects: each
 * attempt is one request, to an address that was checked.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
 * import * as Destination from "@thomasfosterau/effect-biz/webhooks/Destination";
 * import * as WebhookDeliveryQueue from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveryQueue";
 * import * as WebhookSender from "@thomasfosterau/effect-biz/webhooks/WebhookSender";
 *
 * const program = Effect.flatMap(WebhookSender.make(), (sender) => sender.drain);
 *
 * const layer = Layer.mergeAll(
 *   FetchHttpClient.layer,
 *   SecretStore.layerMemory, // your own store of secrets instead
 *   // On Node.js, look the name up with `dns.promises.lookup(name, { all: true })`.
 *   Layer.succeed(Destination.HostResolver, { lookup: () => Effect.succeed([]) }),
 *   // In an application, effect-biz-orm provides the queue. This one is empty.
 *   Layer.succeed(WebhookDeliveryQueue.WebhookDeliveryQueue, {
 *     enqueue: () => Effect.void,
 *     claim: () => Effect.succeed([]),
 *     settle: () => Effect.void,
 *     purge: () => Effect.void,
 *   }),
 * );
 * Effect.runPromise(program.pipe(Effect.provide(layer))).then(({ claimed }) => console.log(claimed)); // 0
 * ```
 */
export const make = (
  options: Options = {},
): Effect.Effect<WebhookSender["Service"], never, Requirements> =>
  Effect.gen(function* () {
    const built = yield* Effect.context<Requirements>();
    // Always those it was built with: a caller's own client could add credentials to what is sent.
    const own = Context.pick(
      WebhookDeliveryQueue.WebhookDeliveryQueue,
      SecretStore.SecretStore,
      Destination.HostResolver,
      HttpClient.HttpClient,
    )(built).pipe(
      Context.add(Destination.AllowedDestinations, yield* Destination.AllowedDestinations),
    );
    // The rest is the caller's, or else the builder's, but for its span, which has ended.
    const rest = Context.omit(Tracer.ParentSpan)(built);
    const queue = yield* WebhookDeliveryQueue.WebhookDeliveryQueue;
    const concurrency = options.concurrency ?? 20;
    const timeout = options.timeout ?? "15 seconds";
    // A batch is sent all at once. Each has the time to look up a name, to send and to be stored.
    const leaseFor = Duration.sum(
      Duration.times(Duration.fromInputUnsafe(timeout), 2),
      Duration.minutes(1),
    );

    const deliver = Effect.fnUntraced(
      function* (claim: WebhookDeliveryQueue.Claim) {
        const { delivery, endpoint } = claim;
        const next = WebhookDelivery.isDue(delivery, endpoint)
          ? yield* attempt(claim, timeout)
          : WebhookDelivery.cancelled(delivery, yield* DateTime.now);
        yield* queue.settle(next);

        return outcomeOf(next);
      },
      (effect, { tenantId, delivery }) =>
        effect.pipe(
          Effect.timeout(leaseFor),
          // A defect too, such as a secret that can't be decrypted: it must not stop the others.
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.as(
                  Effect.logWarning("A webhook's outcome was not stored").pipe(
                    Effect.annotateLogs({
                      error: Subscriber.deliveryError(cause).tag,
                      "webhook_delivery.id": delivery.id,
                    }),
                  ),
                  "unsettled" as const,
                ),
          ),
          Effect.tap((outcome) => Metric.update(Metric.withAttributes(deliveries, { outcome }), 1)),
          Effect.withSpan("WebhookSender.deliver", {
            attributes: {
              "event.type": delivery.eventType,
              "webhook_delivery.id": delivery.id,
              "webhook_endpoint.id": delivery.endpointId,
            },
          }),
          Tenancy.withTenant(tenantId),
          Actor.withActor(Actor.system(NAME)),
        ),
    );
    const runOnce = queue.claim({ limit: concurrency, leaseFor }).pipe(
      Effect.flatMap((claims) => Effect.forEach(claims, deliver, { concurrency: "unbounded" })),
      Effect.map(reportOf),
      Effect.updateContext((current: Context.Context<never>) =>
        Context.merge(Context.merge(rest, current), own),
      ),
      Effect.withSpan("WebhookSender.runOnce"),
    );
    const drainFrom = (total: Report): Effect.Effect<Report, BizError.Unavailable> =>
      Effect.flatMap(runOnce, (round) =>
        round.claimed === 0 ? Effect.succeed(total) : drainFrom(sum(total, round)),
      );

    return WebhookSender.of({ runOnce, drain: Effect.suspend(() => drainFrom(none)) });
  });

/** The {@link WebhookSender} with no relay: the host (a cron trigger) or a test calls `runOnce` or `drain`. */
export const layerOnDemand = (
  options: Options = {},
): Layer.Layer<WebhookSender, never, Requirements> => Layer.effect(WebhookSender, make(options));

/**
 * The {@link WebhookSender} with its relay running: a fiber, until the
 * layer's scope closes, that sends whatever is due and then waits for
 * `pollInterval`. A round that fails is logged, and the relay goes on.
 */
export const layer = (options: Options = {}): Layer.Layer<WebhookSender, never, Requirements> =>
  Layer.effect(
    WebhookSender,
    Effect.tap(make(options), (sender) =>
      sender.drain.pipe(
        Effect.catchTag("Unavailable", ({ service }) =>
          Effect.logWarning("A round of webhooks failed").pipe(Effect.annotateLogs({ service })),
        ),
        Effect.andThen(Effect.sleep(options.pollInterval ?? "1 second")),
        Effect.forever,
        Effect.forkScoped,
      ),
    ),
  );
