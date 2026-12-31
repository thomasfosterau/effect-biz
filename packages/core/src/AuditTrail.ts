/**
 * The audit trail: every domain event that touched a record, in the order they
 * happened, with who did it and which fields changed.
 *
 * It is built from the events alone. {@link subscriber} is one more subscriber
 * of the host's dispatcher, which copies each event it is given to the trail
 * of every record the event touched, once; there is no other way to write to
 * the trail, so it cannot say anything the events do not. It follows that an
 * entry appears once the dispatcher has delivered its event, and that the
 * trail outlives a purge of the outbox.
 *
 * An event touches its aggregate, and whatever else its {@link Tracked}
 * definition says. An entry has ids, codes and field names, as events do, and
 * no personal data.
 *
 * See {@link subscriber} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as BizError from "./BizError.js";
import * as DomainEvent from "./DomainEvent.js";
import * as EntityRef from "./EntityRef.js";
import * as Memory from "./Memory.js";
import * as Page from "./Page.js";
import * as Subscriber from "./Subscriber.js";
import * as Tenancy from "./Tenancy.js";
import type * as UnitOfWork from "./UnitOfWork.js";

/** A field an event changed, with its values before and after when the event carries them. */
export class FieldChange extends Schema.Class<FieldChange, { readonly brand: unique symbol }>(
  "@effect-biz/AuditTrail/FieldChange",
)({
  /** The field's name. */
  field: Schema.NonEmptyString,
  /** Its value before; `None` when the event does not say. */
  from: Schema.OptionFromOptionalKey(Schema.Json),
  /** Its value after; `None` when the event does not say. */
  to: Schema.OptionFromOptionalKey(Schema.Json),
}) {}

/** One thing that happened to a record: an event, without its payload. */
export class Entry extends Schema.Class<Entry, { readonly brand: unique symbol }>(
  "@effect-biz/AuditTrail/Entry",
)({
  /** The event's id. */
  eventId: DomainEvent.EventId,
  /** What happened: the event's type, such as `"sales.order.confirmed"`. */
  type: Schema.NonEmptyString,
  /** When. */
  occurredAt: Schema.DateTimeUtcFromString,
  /** Who did it: the actor's kind and id. */
  actor: DomainEvent.ActorRef,
  /** The company they acted for, when they acted for one. */
  companyId: Schema.OptionFromNullOr(Tenancy.CompanyId),
  /** The record the event is about, which is not always the one whose trail this is in. */
  aggregate: DomainEvent.AggregateRef,
  /** The fields it changed, when it says. */
  changes: Schema.Array(FieldChange),
  /** The id every event of one chain shares. */
  correlationId: Schema.NonEmptyString,
  /** The id of what caused it. */
  causationId: Schema.OptionFromNullOr(Schema.NonEmptyString),
}) {}

/** A place in a trail: an entry's time and id, which the trail is ordered by. */
export type Position = Pick<Entry, "occurredAt" | "eventId">;

/** What a trail is kept in, for {@link make}: a memory layer here, the SQL module's there. */
export interface Store {
  /** Stages an entry into the open unit of work, for each of the records given. */
  readonly append: (
    entry: Entry,
    entities: ReadonlyArray<EntityRef.EntityRef>,
  ) => Effect.Effect<void, UnitOfWork.CommitFailure, Tenancy.TenantContext>;
  /** A record's entries after a position, by time and then id, at most `limit` of them. */
  readonly read: (
    entity: EntityRef.EntityRef,
    after: Option.Option<Position>,
    limit: number,
  ) => Effect.Effect<ReadonlyArray<Entry>, BizError.Unavailable, Tenancy.TenantContext>;
}

/** The trails of the current tenant's records. */
export class AuditTrail extends Context.Service<
  AuditTrail,
  {
    /**
     * One page of a record's trail, the earliest first. It checks no policy:
     * whoever shows the trail does.
     */
    readonly of: (
      entity: EntityRef.EntityRef,
      request?: Page.Request,
    ) => Effect.Effect<
      Page.Page<Entry>,
      BizError.ValidationError | BizError.Unavailable,
      Tenancy.TenantContext
    >;
    /** Adds an entry to the trails of records. Only {@link subscriber} calls it. */
    readonly append: Store["append"];
  }
>()("@effect-biz/AuditTrail/AuditTrail") {}

/** What a cursor of a trail belongs to. */
const SORT = "occurredAt:asc";

const cursorOf = ({ occurredAt, eventId }: Position): Page.Cursor =>
  Page.encodeCursor({ sort: SORT, keys: [Option.some(occurredAt)], id: eventId });

const isEventId = Schema.is(DomainEvent.EventId);

/** The position a cursor names; one of another shape is refused like any other cursor that is not ours. */
const positionOf = (cursor: Page.Cursor): Effect.Effect<Position, BizError.ValidationError> =>
  Effect.flatMap(Effect.fromResult(Page.decodeCursor(cursor, SORT)), ({ keys, id }) => {
    const at = Option.flatten(Array.head(keys));
    return Option.isSome(at) && DateTime.isDateTime(at.value) && isEventId(id)
      ? Effect.succeed({ occurredAt: at.value, eventId: id })
      : Effect.fail(Page.invalidCursor());
  });

/** An {@link AuditTrail} over a store, which does the paging. */
export const make = (store: Store): AuditTrail["Service"] =>
  AuditTrail.of({
    append: store.append,
    of: Effect.fn("AuditTrail.of")(function* (entity, request = {}) {
      const limit = yield* Effect.fromResult(Page.limitOf(request));
      const after = yield* Effect.transposeOption(
        Option.map(Option.fromUndefinedOr(request.cursor), positionOf),
      );
      const found = yield* store.read(entity, after, limit + 1);

      const items = Array.take(found, limit);
      return {
        items,
        nextCursor: found.length > limit ? Option.map(Array.last(items), cursorOf) : Option.none(),
      };
    }),
  });

/** The order of a trail: by time, and by id for events of one instant, which sort as they were recorded. */
const byPosition: Order.Order<Position> = Order.combine(
  Order.mapInput(DateTime.Order, ({ occurredAt }: Position) => occurredAt),
  Order.mapInput(Order.String, ({ eventId }: Position) => eventId),
);

const isSame = (left: EntityRef.EntityRef, right: EntityRef.EntityRef): boolean =>
  left.entityKind === right.entityKind && left.entityId === right.entityId;

/** An in-memory {@link AuditTrail}, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<AuditTrail> = Layer.effect(
  AuditTrail,
  Effect.map(
    Memory.makeLog<{
      readonly entry: Entry;
      readonly entities: ReadonlyArray<EntityRef.EntityRef>;
    }>(),
    (log) =>
      make({
        append: (entry, entities) => Memory.append(log, { entry, entities }),
        read: (entity, after, limit) =>
          Effect.map(Memory.entries(log), (all) => {
            const entries = Array.map(
              Array.filter(all, ({ entities }) =>
                Array.some(entities, (touched) => isSame(touched, entity)),
              ),
              ({ entry }) => entry,
            );
            const rest = Option.match(after, {
              onNone: () => entries,
              onSome: (position) =>
                Array.filter(entries, (entry) => Order.isGreaterThan(byPosition)(entry, position)),
            });
            return Array.take(Array.sort(rest, byPosition), limit);
          }),
      }),
  ),
);

/** What an event's payload says for the trail. */
export interface Described {
  /** The records it touched, besides its aggregate. */
  readonly touches: ReadonlyArray<EntityRef.EntityRef>;
  /** The fields it changed. */
  readonly changes: ReadonlyArray<FieldChange>;
}

/** An event for the trail to keep, and how to read its payload: see {@link tracked}. */
export interface Tracked {
  /** The event's definition. */
  readonly event: DomainEvent.Any;
  /** What one such event says. */
  readonly describe: (
    event: DomainEvent.EventOf<DomainEvent.Any>,
  ) => Effect.Effect<Described, BizError.Unavailable, Tenancy.TenantContext>;
}

/** What {@link tracked} is told about an event. */
export interface TrackedOptions<A> {
  /**
   * The records it touched besides its aggregate: the ticket a message is
   * on, the parties merged away. An effect when the payload does not say and
   * they must be looked up.
   */
  readonly touches?: (
    payload: A,
  ) =>
    | ReadonlyArray<EntityRef.EntityRef>
    | Effect.Effect<
        ReadonlyArray<EntityRef.EntityRef>,
        BizError.Unavailable,
        Tenancy.TenantContext
      >;
  /**
   * The fields it changed, with their values when the payload has them. By
   * default, the names in its payload's `changed`, as this family's
   * `…updated` events have.
   */
  readonly changes?: (payload: A) => ReadonlyArray<FieldChange>;
}

const decodeChanged = Schema.decodeUnknownOption(
  Schema.Struct({ changed: Schema.Array(Schema.NonEmptyString) }),
);

/** The fields a payload names in `changed`. */
const named = ({ payload }: DomainEvent.EventOf<DomainEvent.Any>): ReadonlyArray<FieldChange> =>
  Option.match(decodeChanged(payload), {
    onNone: () => [],
    onSome: ({ changed }) =>
      Array.map(
        changed,
        (field) => new FieldChange({ field, from: Option.none(), to: Option.none() }),
      ),
  });

/**
 * An event with what the trail cannot tell from its envelope: the other
 * records it touched, and the values it changed.
 *
 * @example
 * ```ts
 * import { Option, Schema } from "effect";
 * import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 *
 * const Repriced = DomainEvent.make(
 *   "shop.item.repriced",
 *   Schema.Struct({ listId: Schema.String, from: Schema.String, to: Schema.String }),
 * );
 *
 * const repriced = AuditTrail.tracked(Repriced, {
 *   touches: ({ listId }) => [{ entityKind: "PriceList", entityId: listId }],
 *   changes: ({ from, to }) => [
 *     new AuditTrail.FieldChange({ field: "price", from: Option.some(from), to: Option.some(to) }),
 *   ],
 * });
 * console.log(repriced.event.type); // "shop.item.repriced"
 * ```
 */
export const tracked = <T extends string, A, I>(
  event: DomainEvent.DomainEvent<T, A, I>,
  { touches = () => [], changes }: TrackedOptions<A> = {},
): Tracked => {
  const isPayload = Schema.is(event.payload);
  return {
    event,
    describe: (occurred) => {
      const { payload } = occurred;
      if (!isPayload(payload)) return Effect.succeed({ touches: [], changes: [] });
      const touched = touches(payload);
      return Effect.map(
        Effect.isEffect(touched) ? touched : Effect.succeed(touched),
        (records) => ({
          touches: records,
          changes: changes === undefined ? named(occurred) : changes(payload),
        }),
      );
    },
  };
};

const isTracked = (event: DomainEvent.Any | Tracked): event is Tracked =>
  Predicate.hasProperty(event, "event");

/**
 * Every event given, as {@link tracked} makes it: how a module lists the
 * events it records, which a host then spreads into {@link subscriber}. An
 * event is worth more than its aggregate's trail when it changed another
 * record too, or happened to a part of one: a message of a ticket.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 *
 * const Planted = DomainEvent.make("garden.tree.planted", Schema.Struct({}));
 * const Grafted = DomainEvent.make(
 *   "garden.tree.grafted",
 *   Schema.Struct({ ontoId: Schema.String }),
 * );
 *
 * const auditTrail = AuditTrail.trackedAll([
 *   Planted,
 *   AuditTrail.tracked(Grafted, {
 *     touches: ({ ontoId }) => [{ entityKind: "Tree", entityId: ontoId }],
 *   }),
 * ]);
 * console.log(auditTrail.map(({ event }) => event.type)); // ["garden.tree.planted", "garden.tree.grafted"]
 * ```
 */
export const trackedAll = (
  events: ReadonlyArray<DomainEvent.Any | Tracked>,
): ReadonlyArray<Tracked> =>
  Array.map(events, (event) => (isTracked(event) ? event : tracked(event)));

/** The name {@link subscriber}'s events are handled under in the inbox. */
export const subscriberName = "core.audit-trail";

/**
 * The subscriber that keeps the trail, for the host's dispatcher: give it
 * every event the trail is to have, those of `./Notes`, `./Attachments` and
 * `./Retention` included. An event given on its own touches its aggregate
 * only; one given more than once touches the records of each.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const Updated = DomainEvent.make(
 *   "sales.order.updated",
 *   Schema.Struct({ changed: Schema.Array(Schema.String) }),
 * );
 *
 * const program = Effect.gen(function* () {
 *   const dispatcher = yield* Dispatcher.make([yield* AuditTrail.subscriber([Updated])]);
 *   const aggregate = { kind: "Order", id: "SO-1", version: 2 };
 *   yield* UnitOfWork.transaction(
 *     EventRecorder.record(Updated.of({ aggregate, payload: { changed: ["dueDate"] } })),
 *   );
 *   yield* dispatcher.drain;
 *   const trail = yield* AuditTrail.AuditTrail;
 *   const { items } = yield* trail.of({ entityKind: "Order", entityId: "SO-1" });
 *   return items.map(({ type, actor, changes }) => [type, actor.id, changes[0]?.field]);
 * });
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       AuditTrail.layerMemory,
 *       Outbox.layerMemory,
 *       Subscriber.layerInboxMemory,
 *       UnitOfWork.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 * const entries = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("import")),
 *   ),
 * );
 * console.log(entries); // [["sales.order.updated", "import", "dueDate"]]
 * ```
 */
export const subscriber = (
  events: ReadonlyArray<DomainEvent.Any | Tracked>,
): Effect.Effect<
  Subscriber.Subscriber,
  never,
  AuditTrail | Subscriber.Inbox | UnitOfWork.UnitOfWork
> => {
  const all = trackedAll(events);
  return Subscriber.make(
    subscriberName,
    Array.dedupeWith(
      Array.map(all, ({ event }) => event),
      (left: DomainEvent.Any, right: DomainEvent.Any) => left.type === right.type,
    ),
    (event) =>
      Effect.gen(function* () {
        const trail = yield* AuditTrail;
        const { aggregate } = event;
        const described = yield* Effect.forEach(
          Array.filter(all, (each) => each.event.type === event.type),
          ({ describe }) => describe(event),
          { concurrency: 1 },
        );
        const changes = Array.dedupe(Array.flatMap(described, (each) => each.changes));
        yield* trail.append(
          new Entry({ ...Struct.omit(event, ["version", "tenantId", "payload"]), changes }),
          Array.dedupeWith(
            [
              { entityKind: aggregate.kind, entityId: aggregate.id },
              ...Array.flatMap(described, ({ touches }) => touches),
            ],
            isSame,
          ),
        );
      }),
  );
};
