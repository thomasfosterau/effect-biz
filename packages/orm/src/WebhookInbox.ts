/**
 * Core's `WebhookInbox` in the host's database: Postgres, SQLite or
 * Cloudflare D1. It keeps which events of each provider were acted on.
 *
 * {@link module} is its table, for the host's `Migrator.run`, and
 * {@link layer} the inbox over it. Only a host that is sent webhooks needs
 * either.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Dialect from "./sql/Dialect.js";
import type * as Migrator from "./sql/Migrator.js";
import * as RowSecurity from "./sql/RowSecurity.js";
import * as SqlUnitOfWork from "./sql/SqlUnitOfWork.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Constraint from "@thomasfosterau/effect-orm/Constraint";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq, lt } from "@thomasfosterau/effect-orm/Expr";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Migrations from "./Migrations.js";
import * as Statements from "./Statements.js";
import * as Tables from "./Tables.js";

/** The table as it is now. */
const tables = Tables.make((declare) => {
  const marks = declare.table(
    "webhook_inbox",
    {
      tenantId: declare.id(Tenancy.TenantId),
      provider: declare.text(Schema.String),
      eventId: declare.text(Schema.String),
      markedAt: declare.timestamp(),
    },
    (mark) => [Constraint.primaryKey({ columns: [mark.tenantId, mark.provider, mark.eventId] })],
  );
  // What `purge` finds the old ones by, whichever tenant's they are.
  return { marks, indexes: [declare.index(marks, "marked_at_idx", [marks.markedAt])] };
});

/** The inbox's table, for `Migrator.run`. It depends on no other module. */
export const module: Migrator.Module = Migrations.make({
  name: "webhook-inbox",
  dependsOn: [],
  // `purge` clears every tenant's old marks.
  acrossTenants: ["webhook_inbox"],
  versions: [
    {
      id: "0001_create_webhook_inbox",
      declared: Effect.map(tables, ({ marks, indexes }) => [marks, ...indexes]),
    },
  ],
});

const make = Effect.fnUntraced(function* () {
  const { marks } = yield* tables;
  const client = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const db = yield* Effect.orDie(Client.make(Database.make("webhook-inbox", { marks })));

  const statementOf = (query: Statements.Query) =>
    Effect.provideService(Statements.statement(query), SqlClient.SqlClient, client);

  return WebhookInbox.WebhookInbox.of({
    has: ({ provider, eventId }) =>
      Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
        Statements.read(
          db
            .select({ eventId: marks.eventId })
            .from(marks)
            .where(
              and(
                eq(marks.tenantId, tenantId),
                eq(marks.provider, provider),
                eq(marks.eventId, eventId),
              ),
            ),
        ).pipe(Effect.map(Array.isReadonlyArrayNonEmpty)),
      ),
    mark: (event) =>
      Effect.gen(function* () {
        const tenantId = yield* Tenancy.currentTenant;
        const markedAt = yield* DateTime.now;
        const insert = yield* statementOf(
          db
            .insert(marks)
            .values({ tenantId, provider: event.provider, eventId: event.eventId, markedAt })
            .onConflictDoNothing()
            .returning({ eventId: marks.eventId }),
        );
        yield* SqlUnitOfWork.stage(
          committer,
          SqlUnitOfWork.guarded(insert, {
            conflict: Effect.succeed(WebhookInbox.alreadyMarked(event)),
          }),
        );
      }),
    purge: (olderThan) =>
      Effect.gen(function* () {
        const before = DateTime.subtractDuration(yield* DateTime.now, olderThan);
        const old = yield* statementOf(db.deleteFrom(marks).where(lt(marks.markedAt, before)));
        yield* committer
          .commit([SqlUnitOfWork.unguarded(old)])
          .pipe(Effect.catchTag("ConcurrencyConflict", Effect.die), RowSecurity.acrossTenants);
      }),
  });
});

/**
 * Core's `WebhookInbox`, over the table that {@link module} makes. A mark is
 * a row that commits with the work it is for.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as WebhookInbox from "@thomasfosterau/effect-biz/WebhookInbox";
 * import * as Storage from "@thomasfosterau/effect-biz-orm/WebhookInbox";
 *
 * const deliver = WebhookInbox.once(
 *   { provider: "stripe", eventId: "evt_1" },
 *   Effect.succeed("acted on"), // in an application, a command
 * );
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Storage.module]);
 *   return [yield* deliver, yield* deliver];
 * });
 *
 * const layer = Storage.layer.pipe(
 *   Layer.provideMerge(SqlUnitOfWork.layer()),
 *   Layer.provideMerge(Testing.layerSqlite), // your own database instead
 * );
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then((outcomes) => console.log(outcomes.map(Option.getOrNull))); // ["acted on", null]
 * ```
 */
export const layer: Layer.Layer<
  WebhookInbox.WebhookInbox,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(WebhookInbox.WebhookInbox, make());
