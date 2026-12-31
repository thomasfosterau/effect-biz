/**
 * Erasing what people wrote and uploaded about a set of records, for a
 * privacy request or at the end of a retention period.
 *
 * {@link purge} is the one call: given the records, it erases every note and
 * attachment on them, and records that it did. The host says which records:
 * a party, and whatever else of theirs it holds (their tickets, their
 * orders), since only it knows them all.
 *
 * See {@link purge} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Actor from "./Actor.js";
import * as Attachments from "./Attachments.js";
import * as AuditTrail from "./AuditTrail.js";
import * as BizError from "./BizError.js";
import * as DomainEvent from "./DomainEvent.js";
import * as EntityRef from "./EntityRef.js";
import * as EventRecorder from "./EventRecorder.js";
import * as Id from "./Id.js";
import * as Notes from "./Notes.js";
import * as Page from "./Page.js";
import type * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** The id of one purge. */
export const PurgeId = Id.make("PurgeId");

/** The id of one purge. */
export type PurgeId = typeof PurgeId.Type;

/** The notes and attachments of some records were erased, each with its own event too. */
export const Purged = DomainEvent.make(
  "retention.records.purged",
  Schema.Struct({
    purgeId: PurgeId,
    /** The records. */
    entities: Schema.Array(EntityRef.EntityRef),
    /** How many notes were erased. */
    notes: Schema.Int,
    /** How many attachments were erased. */
    attachments: Schema.Int,
  }),
);

/** The event of a purge for `AuditTrail.subscriber`, also in the trail of every record it covered. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = [
  AuditTrail.tracked(Purged, { touches: ({ entities }) => entities }),
];

/** What {@link purge} did. */
export type Purge = (typeof Purged)["payload"]["Type"];

/** The ids of everything a list holds. */
const everyId = <I, E, R>(
  list: (request: Page.Request) => Effect.Effect<Page.Page<{ readonly id: I }>, E, R>,
): Effect.Effect<ReadonlyArray<I>, E, R> => {
  const from = (
    before: ReadonlyArray<I>,
    request: Page.Request,
  ): Effect.Effect<ReadonlyArray<I>, E, R> =>
    Effect.flatMap(list(request), ({ items, nextCursor }) => {
      const all = Array.appendAll(
        before,
        Array.map(items, ({ id }) => id),
      );
      return Option.match(nextCursor, {
        onNone: () => Effect.succeed(all),
        onSome: (cursor) => from(all, { limit: Page.maxLimit, cursor }),
      });
    });
  return from([], { limit: Page.maxLimit });
};

/**
 * Erases every note and attachment on the records given, for good, and
 * records {@link Purged}. It checks no policy: the host does.
 *
 * Each note and attachment is erased in a unit of work of its own, so a purge
 * that fails part-way has erased some: run it again, and it erases the rest.
 * One added while it runs may be missed. What the records' own modules hold,
 * and copies outside this package (backups, a search index), are the host's
 * to erase; its subscriber to {@link Purged} is a place to do so.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 * import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Notes from "@thomasfosterau/effect-biz/Notes";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Retention from "@thomasfosterau/effect-biz/Retention";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const party = { entityKind: "Party", entityId: "0190a6e4-1c2d-7abc-8def-0000000000d1" };
 *
 * const program = Effect.gen(function* () {
 *   const notes = yield* Notes.Notes;
 *   yield* notes.add({ entity: party, body: "Prefers a call after five" });
 *   const purged = yield* Retention.purge([party]);
 *   return [purged.notes, purged.attachments, (yield* notes.list(party)).items.length];
 * });
 *
 * const layer = Layer.mergeAll(Notes.layer, Attachments.layer()).pipe(
 *   Layer.provideMerge(EventRecorder.layer),
 *   Layer.provideMerge(
 *     Layer.mergeAll(
 *       Notes.layerRepositoryMemory,
 *       Attachments.layerRepositoryMemory,
 *       BlobStore.layerMemory,
 *       UnitOfWork.layerMemory,
 *       Outbox.layerMemory,
 *       Id.layerSequential,
 *     ),
 *   ),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("privacy")),
 *   ),
 * ).then(console.log); // [1, 0, 0]
 * ```
 */
export const purge: (
  entities: Array.NonEmptyReadonlyArray<EntityRef.EntityRef>,
) => Effect.Effect<
  Purge,
  BizError.ValidationError | BizError.ConcurrencyConflict | BizError.Unavailable,
  | Notes.Notes
  | Attachments.Attachments
  | EventRecorder.EventRecorder
  | Id.IdGenerator
  | UnitOfWork.UnitOfWork
  | Tenancy.TenantContext
  | Actor.CurrentActor
> = Effect.fn("Retention.purge")(function* (raw: Array.NonEmptyReadonlyArray<EntityRef.EntityRef>) {
  const entities = yield* BizError.decodeUnknown(Schema.NonEmptyArray(EntityRef.EntityRef))(raw);
  const notes = yield* Notes.Notes;
  const attachments = yield* Attachments.Attachments;
  // Listed in full before any is erased: inside a caller's transaction, a list never shrinks.
  const noteIds = yield* Effect.forEach(
    entities,
    (entity) => everyId((request) => notes.list(entity, request)),
    { concurrency: 1 },
  );
  const attachmentIds = yield* Effect.forEach(
    entities,
    (entity) => everyId((request) => attachments.list(entity, request)),
    { concurrency: 1 },
  );
  const toErase = {
    notes: Array.dedupe(Array.flatten(noteIds)),
    attachments: Array.dedupe(Array.flatten(attachmentIds)),
  };
  // One that has just been listed is stored: nothing deletes it.
  yield* Effect.forEach(toErase.notes, (id) => notes.erase(id), {
    concurrency: 1,
    discard: true,
  }).pipe(Effect.catchTag("NotFound", Effect.die));
  yield* Effect.forEach(toErase.attachments, (id) => attachments.erase(id), {
    concurrency: 1,
    discard: true,
  }).pipe(Effect.catchTag("NotFound", Effect.die));
  const purgeId = yield* Id.generate(PurgeId);
  const payload = {
    purgeId,
    entities,
    notes: toErase.notes.length,
    attachments: toErase.attachments.length,
  };
  yield* UnitOfWork.transaction(
    EventRecorder.record(
      Purged.of({ aggregate: { kind: "Purge", id: purgeId, version: 1 }, payload }),
    ),
  );

  return payload;
});
