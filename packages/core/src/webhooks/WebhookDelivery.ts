/**
 * The webhook delivery model: one event for one endpoint, every attempt to
 * send it, and the rules of when it is tried again and when it is given up.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Id from "../Id.js";
import { patched } from "../internal/crud.js";
import * as WebhookEndpoint from "./WebhookEndpoint.js";

/** The kind of entity a webhook delivery is: what errors and policies name. */
export const ENTITY = "WebhookDelivery";

/** The id of a webhook delivery. */
export const WebhookDeliveryId = Id.make("WebhookDeliveryId");

/** The id of a webhook delivery. */
export type WebhookDeliveryId = typeof WebhookDeliveryId.Type;

/**
 * Where a delivery is:
 *
 * - `pending`: it is to be sent, or sent again;
 * - `delivered`: the receiver answered with a 2xx status;
 * - `failed`: it was given up;
 * - `cancelled`: its endpoint was turned off before it was sent.
 */
export const Status = Schema.Literals(["pending", "delivered", "failed", "cancelled"]);

/** Where a delivery is. */
export type Status = typeof Status.Type;

/**
 * Why an attempt got no answer:
 *
 * - `address-refused`: the host doesn't allow the URL now, or its host has no
 *   address (`./Destination`);
 * - `secret-missing`: the endpoint's signing secret is not in the host's store;
 * - `timeout`: no answer came in time;
 * - `connection`: the connection or the exchange failed.
 */
export const Failure = Schema.Literals([
  "address-refused",
  "secret-missing",
  "timeout",
  "connection",
]);

/** Why an attempt got no answer. */
export type Failure = typeof Failure.Type;

/** How much of an answer's body is kept, in bytes. */
export const RESPONSE_BYTES = 1024;

/** One attempt to send a delivery. */
export const Attempt = Schema.Struct({
  /** When it began. */
  at: Schema.DateTimeUtcFromString,
  /** How long the answer took, or the failure, in milliseconds. */
  millis: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The HTTP status of the answer; `None` when there was none. */
  status: Schema.OptionFromNullOr(Schema.Int),
  /** Why there was no answer. */
  failure: Schema.OptionFromNullOr(Failure),
  /** The start of the answer's body, for whoever looks into a failure. */
  response: Schema.OptionFromNullOr(Schema.String),
});

/** One attempt to send a delivery. */
export type Attempt = typeof Attempt.Type;

/** One event for one endpoint. */
export class WebhookDelivery extends Schema.Class<
  WebhookDelivery,
  { readonly brand: unique symbol }
>("@effect-biz/webhooks/WebhookDelivery/WebhookDelivery")({
  /** Its id. */
  id: WebhookDeliveryId,
  /** The endpoint it is for. */
  endpointId: WebhookEndpoint.WebhookEndpointId,
  /** The event's id, which the receiver gets as `webhook-id`. */
  eventId: DomainEvent.EventId,
  /** The event's type, without its version. */
  eventType: Schema.NonEmptyString,
  /** What is sent: the event as a CloudEvent, in JSON. */
  body: Schema.NonEmptyString,
  /** Where it is. */
  status: Status,
  /** When it was first to be sent, or last replayed. */
  startedAt: Schema.DateTimeUtcFromString,
  /** How many attempts there were since. */
  tries: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The latest attempts, replays included: the oldest first, and {@link ATTEMPTS_KEPT} at most. */
  attempts: Schema.Array(Attempt),
  /** When it is sent next; `None` once it is settled. */
  nextAttemptAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** When it was delivered, given up or cancelled; `None` while it is pending. */
  settledAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** Who started and last changed it. */
  audit: Audit.AuditFields,
}) {}

/** How many attempts a delivery keeps. */
export const ATTEMPTS_KEPT = 30;

/**
 * How long after each failed attempt the next one is: ten attempts over about
 * three days, as Standard Webhooks suggests.
 */
export const retryDelays: ReadonlyArray<Duration.Duration> = [
  Duration.seconds(5),
  Duration.minutes(5),
  Duration.minutes(30),
  Duration.hours(2),
  Duration.hours(5),
  Duration.hours(10),
  Duration.hours(14),
  Duration.hours(20),
  Duration.hours(24),
];

/** The longest wait that a receiver can ask for. */
const longestWait = Duration.hours(24);

/** What an attempt came to, as {@link attempted} judges it. */
export interface Attempted {
  /** The attempt. */
  readonly attempt: Attempt;
  /** How long the receiver asked to be left alone (`retry-after`). At most 24 hours of it count. */
  readonly retryAfter: Option.Option<Duration.Duration>;
  /** From 0 to 1: how much of a tenth is added to the wait, so that retries don't come all at once. */
  readonly jitter: number;
}

const settled = (delivery: WebhookDelivery, status: Status, now: DateTime.Utc) =>
  new WebhookDelivery(
    patched(delivery, { status, nextAttemptAt: Option.none(), settledAt: Option.some(now) }),
  );

const isSuccess = ({ status }: Attempt): boolean =>
  Option.exists(status, (code) => code >= 200 && code < 300);

/** Whether the receiver said that it is gone for good. */
const isGone = ({ status }: Attempt): boolean => Option.contains(status, 410);

/** A delivery after an attempt: delivered, given up, or to be tried again. */
export const attempted = (
  delivery: WebhookDelivery,
  { attempt, retryAfter, jitter }: Attempted,
  now: DateTime.Utc,
): WebhookDelivery => {
  const next = new WebhookDelivery(
    patched(delivery, {
      tries: delivery.tries + 1,
      attempts: Array.takeRight([...delivery.attempts, attempt], ATTEMPTS_KEPT),
    }),
  );
  if (isSuccess(attempt)) return settled(next, "delivered", now);
  const delay = isGone(attempt) ? Option.none() : Array.get(retryDelays, delivery.tries);
  return Option.match(delay, {
    onNone: () => settled(next, "failed", now),
    onSome: (usual) => {
      const wait = Duration.max(
        Duration.times(usual, 1 + jitter / 10),
        Duration.min(
          Option.getOrElse(retryAfter, () => Duration.zero),
          longestWait,
        ),
      );
      return new WebhookDelivery(
        patched(next, { nextAttemptAt: Option.some(DateTime.addDuration(now, wait)) }),
      );
    },
  });
};

/** A delivery that is not to be sent any more, as its endpoint is off. */
export const cancelled = (delivery: WebhookDelivery, now: DateTime.Utc): WebhookDelivery =>
  settled(delivery, "cancelled", now);

/** A settled delivery that is to be sent once more, with every retry again. */
export const replayed = (delivery: WebhookDelivery, now: DateTime.Utc): WebhookDelivery =>
  new WebhookDelivery(
    patched(delivery, {
      status: "pending",
      startedAt: now,
      tries: 0,
      nextAttemptAt: Option.some(now),
      settledAt: Option.none(),
    }),
  );

/**
 * What a delivery that was given up says of its endpoint: that it is `gone`,
 * as it answered so, or that it may be `failing`. It is failing if nothing
 * else was delivered to it since this delivery's `startedAt`.
 */
export const verdictOf = (delivery: WebhookDelivery): Option.Option<"gone" | "failing"> =>
  delivery.status === "failed"
    ? Option.some(Option.exists(Array.last(delivery.attempts), isGone) ? "gone" : "failing")
    : Option.none();

/**
 * Whether an endpoint is still to be sent a delivery: it is on, and was not
 * turned off and on again since the delivery started.
 */
export const isDue = (
  { startedAt }: Pick<WebhookDelivery, "startedAt">,
  endpoint: WebhookEndpoint.WebhookEndpoint,
): boolean =>
  WebhookEndpoint.isOn(endpoint) && DateTime.isGreaterThanOrEqualTo(startedAt, endpoint.enabledAt);
