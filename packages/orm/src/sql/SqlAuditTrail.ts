/**
 * Core's `AuditTrail.AuditTrail` over SQL, in the `audit_entries` table: one
 * row for each record an event touched.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Column from "./Column.js";
import * as Dialect from "./Dialect.js";
import * as SqlFailure from "./internal/sqlFailure.js";
import type * as Migrator from "./Migrator.js";
import * as SqlUnitOfWork from "./SqlUnitOfWork.js";
import * as Tables from "./Tables.js";

const TABLE = "audit_entries";

/** Creates the table of the audit trail's entries: one of `Foundation.module`'s migrations. */
export const migration: Migrator.Migration = {
  id: "0004_create_audit_entries",
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = yield* Tables.name(TABLE);
    const dialect = yield* Dialect.current;

    const id = sql.literal(dialect.idType);
    return [
      // The key is the order a trail is read in, and holds an event once per record.
      sql`CREATE TABLE ${sql(table)} (
        tenant_id ${id} NOT NULL,
        entity_kind text NOT NULL,
        entity_id text NOT NULL,
        occurred_at ${sql.literal(dialect.timestampType)} NOT NULL,
        event_id ${id} NOT NULL,
        entry text NOT NULL,
        PRIMARY KEY (tenant_id, entity_kind, entity_id, occurred_at, event_id)
      )`,
    ];
  }),
};

const EntryFromJson = Schema.fromJsonString(AuditTrail.Entry);

const Rows = Schema.Array(Schema.Struct({ entry: EntryFromJson }));

const make = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const columns = yield* Column.columns;
  const table = yield* Tables.name(TABLE);

  const encodeTime = (at: DateTime.Utc) => Effect.orDie(Schema.encodeEffect(columns.timestamp)(at));
  return AuditTrail.make({
    append: Effect.fnUntraced(function* (entry, entities) {
      const tenantId = yield* Tenancy.currentTenant;
      const at = yield* encodeTime(entry.occurredAt);
      const encoded = yield* Effect.orDie(Schema.encodeEffect(EntryFromJson)(entry));
      yield* Effect.forEach(
        entities,
        ({ entityKind, entityId }) =>
          SqlUnitOfWork.stage(
            committer,
            SqlUnitOfWork.unguarded(
              sql`INSERT INTO ${sql(table)} (tenant_id, entity_kind, entity_id, occurred_at, event_id, entry)
                VALUES (${tenantId}, ${entityKind}, ${entityId}, ${at}, ${entry.eventId}, ${encoded})`,
            ),
          ),
        { concurrency: 1, discard: true },
      );
    }),
    read: Effect.fnUntraced(function* ({ entityKind, entityId }, after, limit) {
      const tenantId = yield* Tenancy.currentTenant;
      const rest = Option.match(after, {
        onNone: () => Effect.succeed(sql``),
        onSome: ({ occurredAt, eventId }) =>
          Effect.map(
            encodeTime(occurredAt),
            (at) => sql`AND (occurred_at, event_id) > (${at}, ${eventId})`,
          ),
      });
      const rows = yield* sql`SELECT entry FROM ${sql(table)}
        WHERE tenant_id = ${tenantId} AND entity_kind = ${entityKind} AND entity_id = ${entityId} ${yield* rest}
        ORDER BY occurred_at, event_id LIMIT ${limit}`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Rows)),
        Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
      );

      return Array.map(rows, ({ entry }) => entry);
    }),
  });
});

/**
 * The `AuditTrail.AuditTrail` over the `audit_entries` table that
 * `Foundation.module`'s migrations create.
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
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlAuditTrail from "@thomasfosterau/effect-biz-orm/sql/SqlAuditTrail";
 * import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const Shipped = DomainEvent.make("example.order.shipped", Schema.Struct({}));
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Foundation.module]);
 *   const dispatcher = yield* Dispatcher.make([yield* AuditTrail.subscriber([Shipped])]);
 *   yield* UnitOfWork.transaction(
 *     EventRecorder.record(
 *       Shipped.of({ aggregate: { kind: "Order", id: "SO-1", version: 1 }, payload: {} }),
 *     ),
 *   );
 *   yield* dispatcher.drain;
 *   const trail = yield* AuditTrail.AuditTrail;
 *   const { items } = yield* trail.of({ entityKind: "Order", entityId: "SO-1" });
 *   return items.map(({ type }) => type);
 * });
 *
 * const layer = EventRecorder.layer.pipe(
 *   Layer.provideMerge(Layer.mergeAll(SqlAuditTrail.layer, SqlOutbox.layer(), Id.layer)),
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite),
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * ).then(console.log); // ["example.order.shipped"]
 * ```
 */
export const layer: Layer.Layer<
  AuditTrail.AuditTrail,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(AuditTrail.AuditTrail, make());
