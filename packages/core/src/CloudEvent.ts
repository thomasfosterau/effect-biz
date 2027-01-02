/**
 * The wire format of a domain event outside the process: a
 * [CloudEvents 1.0](https://cloudevents.io) event in structured JSON, which
 * any queue, webhook or broker can carry.
 *
 * {@link fromEnvelope} turns a recorded event's envelope into one, and
 * {@link toEnvelope} turns it back with nothing lost, so that a consumer
 * decodes the payload with the event's own definition:
 *
 * | Attribute | Holds |
 * | --- | --- |
 * | `id` | the event id, which every delivery of the event shares |
 * | `source` | `effect-biz/<module>`, from the first segment of the event type |
 * | `type` | the event type and the version of its payload: `sales.order.confirmed.v1` |
 * | `subject` | the aggregate: `SalesOrder/<id>` |
 * | `time` | when the event was recorded |
 * | `data` | the payload, encoded as JSON by its definition's schema |
 * | `tenantid`, `companyid` | the tenant, and the company when it has one |
 * | `correlationid`, `causationid` | the chain it belongs to, and its cause when it has one |
 * | `aggregateversion` | the aggregate's version once the command committed |
 * | `actorkind`, `actorid` | who acted |
 *
 * The attributes after `data` are CloudEvents extensions. One that is not
 * listed (a broker adds its own) is ignored.
 *
 * See {@link fromEnvelope} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Actor from "./Actor.js";
import * as BizError from "./BizError.js";
import * as DomainEvent from "./DomainEvent.js";
import * as Tenancy from "./Tenancy.js";

/** The media type of one event in structured JSON, for a `content-type` header. */
export const contentType = "application/cloudevents+json; charset=UTF-8";

/** An attribute that is left out when it is `None`, as the JSON format asks; a `null` reads as left out. */
const optional = <S extends Schema.Top>(schema: S) =>
  Schema.OptionFromOptionalNullOr(schema, { onNoneEncoding: "omit" });

/** A domain event as a CloudEvents 1.0 event. Its encoded form is the structured JSON. */
export class CloudEvent extends Schema.Class<CloudEvent, { readonly brand: unique symbol }>(
  "@effect-biz/CloudEvent/CloudEvent",
)({
  /** The version of CloudEvents. */
  specversion: Schema.Literal("1.0"),
  /** The event's own id: what a receiver drops a repeated delivery by. */
  id: DomainEvent.EventId,
  /** Where it comes from: `effect-biz/<module>`. */
  source: Schema.NonEmptyString,
  /** The event type and its version: `sales.order.confirmed.v1`. */
  type: Schema.NonEmptyString,
  /** The aggregate it is about: `<kind>/<id>`. */
  subject: Schema.NonEmptyString,
  /** When it was recorded. */
  time: Schema.DateTimeUtcFromString,
  /** What `data` is. */
  datacontenttype: Schema.Literal("application/json"),
  /** The payload, as JSON. */
  data: Schema.Json,
  /** The tenant it happened in. */
  tenantid: Tenancy.TenantId,
  /** The company the recording command acted for, when it acted for one. */
  companyid: optional(Tenancy.CompanyId),
  /** The id every event of one chain shares. */
  correlationid: Schema.NonEmptyString,
  /** The id of what caused it; `None` for the first of a chain. */
  causationid: optional(Schema.NonEmptyString),
  /** The aggregate's version once the recording command committed. */
  aggregateversion: DomainEvent.AggregateRef.fields.version,
  /** What kind of principal acted. */
  actorkind: Actor.ActorKind,
  /** The host's id for the principal. */
  actorid: Schema.NonEmptyString,
}) {}

/** An event as one JSON string, and read back: the body of a message or a request. */
export const CloudEventFromJson = Schema.fromJsonString(CloudEvent);

/** An event, as {@link CloudEventFromJson} decodes it. */
export type CloudEventFromJson = typeof CloudEventFromJson.Type;

/** An aggregate's kind within a subject: the separator, and what escapes it, are escaped. */
const escapeKind = (kind: string): string => kind.replaceAll("%", "%25").replaceAll("/", "%2F");
const unescapeKind = (kind: string): string => kind.replaceAll("%2F", "/").replaceAll("%25", "%");

/** An event type and its version: the last segment is the version's. */
const TYPE = /^(.+)\.v([1-9][0-9]*)$/su;

/** A kind and an id: the id may hold the separator. */
const SUBJECT = /^([^/]+)\/(.+)$/su;

/** The two groups of a pattern in a value, or a `ValidationError` at the attribute. */
const parts = (
  attribute: string,
  pattern: RegExp,
  value: string,
  expected: string,
): Effect.Effect<readonly [string, string], BizError.ValidationError> =>
  Option.match(Option.fromNullishOr(pattern.exec(value)), {
    onNone: () => Effect.fail(BizError.invalid([attribute], `Expected ${expected}`)),
    onSome: ([, first = "", second = ""]) => Effect.succeed([first, second] as const),
  });

/**
 * The CloudEvent of a recorded event, its payload as it was recorded.
 *
 * @example
 * ```ts
 * import { DateTime, Effect, Option, Schema } from "effect";
 * import * as CloudEvent from "@thomasfosterau/effect-biz/CloudEvent";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const OrderConfirmed = DomainEvent.make(
 *   "sales.order.confirmed",
 *   Schema.Struct({ orderId: Schema.String }),
 * );
 *
 * const envelope = new DomainEvent.Envelope({
 *   eventId: DomainEvent.EventId.make("00000000-0000-7000-8000-000000000001"),
 *   type: OrderConfirmed.type,
 *   version: OrderConfirmed.version,
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   companyId: Option.none(),
 *   aggregate: new DomainEvent.AggregateRef({ kind: "SalesOrder", id: "o-1", version: 2 }),
 *   occurredAt: DateTime.makeUnsafe(0),
 *   actor: new DomainEvent.ActorRef({ kind: "user", id: "u-1" }),
 *   correlationId: "request-1",
 *   causationId: Option.none(),
 *   payload: { orderId: "o-1" },
 * });
 *
 * const program = Effect.gen(function* () {
 *   const sent = CloudEvent.fromEnvelope(envelope);
 *   const body = yield* Schema.encodeEffect(CloudEvent.CloudEventFromJson)(sent);
 *
 *   // Elsewhere: read it, and decode the payload with the event's definition.
 *   const received = yield* Schema.decodeEffect(CloudEvent.CloudEventFromJson)(body);
 *   const event = yield* OrderConfirmed.decode(yield* CloudEvent.toEnvelope(received));
 *   return [received.source, received.type, received.subject, event.payload.orderId];
 * });
 *
 * console.log(Effect.runSync(program));
 * // ["effect-biz/sales", "sales.order.confirmed.v1", "SalesOrder/o-1", "o-1"]
 * ```
 */
export const fromEnvelope = (envelope: DomainEvent.Envelope): CloudEvent =>
  new CloudEvent({
    specversion: "1.0",
    id: envelope.eventId,
    source: `effect-biz/${envelope.type.replace(/\..*$/su, "")}`,
    type: `${envelope.type}.v${envelope.version}`,
    subject: `${escapeKind(envelope.aggregate.kind)}/${envelope.aggregate.id}`,
    time: envelope.occurredAt,
    datacontenttype: "application/json",
    data: envelope.payload,
    tenantid: envelope.tenantId,
    companyid: envelope.companyId,
    correlationid: envelope.correlationId,
    causationid: envelope.causationId,
    aggregateversion: envelope.aggregate.version,
    actorkind: envelope.actor.kind,
    actorid: envelope.actor.id,
  });

/**
 * The envelope of a CloudEvent that {@link fromEnvelope} made, which the
 * event's definition decodes. A `type` with no version, or a `subject` that
 * names no aggregate, is a `ValidationError`.
 */
export const toEnvelope = (
  event: CloudEvent,
): Effect.Effect<DomainEvent.Envelope, BizError.ValidationError> =>
  Effect.gen(function* () {
    const [type, version] = yield* parts("type", TYPE, event.type, "<event type>.v<version>");
    const [kind, id] = yield* parts("subject", SUBJECT, event.subject, "<kind>/<id>");
    const at = yield* Effect.mapError(
      BizError.decodeUnknown(DomainEvent.Version)(Number(version)),
      (error) => BizError.at(error, ["type"]),
    );

    return new DomainEvent.Envelope({
      eventId: event.id,
      type,
      version: at,
      tenantId: event.tenantid,
      companyId: event.companyid,
      aggregate: new DomainEvent.AggregateRef({
        kind: unescapeKind(kind),
        id,
        version: event.aggregateversion,
      }),
      occurredAt: event.time,
      actor: new DomainEvent.ActorRef({ kind: event.actorkind, id: event.actorid }),
      correlationId: event.correlationid,
      causationId: event.causationid,
      payload: event.data,
    });
  });
