/**
 * The durable workflow engine on the host's own database, Postgres or SQLite.
 *
 * {@link layer} is Effect's cluster engine in one process. What a workflow has
 * done, waits for and was told is stored before it is acted on, so after a
 * restart it goes on from there. Only the `WorkflowEngine` service is used
 * elsewhere in this package: tests give Effect's `WorkflowEngine.layerMemory`,
 * and a host that runs a cluster gives `ClusterWorkflowEngine.layer` over its
 * own `Sharding`.
 *
 * Cloudflare D1 has no interactive transactions, which the engine's storage
 * needs, so there the layers fail with {@link UnsupportedDatabase}.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Dialect from "@thomasfosterau/effect-biz-sql/Dialect";
import * as Tables from "@thomasfosterau/effect-biz-sql/Tables";
import * as ClusterWorkflowEngine from "effect/cluster/ClusterWorkflowEngine";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as SqlMessageStorage from "effect/cluster/SqlMessageStorage";
import * as SqlRunnerStorage from "effect/cluster/SqlRunnerStorage";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";

/** Raised when the database cannot hold the engine's state. */
export class UnsupportedDatabase extends Schema.TaggedError<
  UnsupportedDatabase,
  { readonly brand: unique symbol }
>()("UnsupportedDatabase", {
  /** The database's dialect. */
  dialect: Dialect.Name,
}) {
  /** A message naming the dialect. */
  override get message(): string {
    return `The workflow engine cannot run on ${this.dialect}, which has no interactive transactions: use Postgres or SQLite`;
  }
}

/**
 * What the engine's tables start with: effect-biz's own prefix, then
 * `workflow`. The storage quotes a table's name whole and names its indexes
 * after it, so a schema can only be part of the prefix.
 */
const prefix = Effect.map(Effect.service(Tables.Current), (naming) =>
  Option.match(naming.schema, {
    onNone: () => `${naming.prefix}workflow`,
    onSome: (schema) => `${schema}_${naming.prefix}workflow`,
  }),
);

/** The prefix, on a database that can hold the engine's state. */
const supported = Effect.fnUntraced(function* () {
  const { interactiveTransactions, name } = yield* Dialect.current;
  return interactiveTransactions
    ? { prefix: yield* prefix }
    : yield* new UnsupportedDatabase({ dialect: name });
});

/**
 * Creates and updates the engine's tables: for a deploy step whose connection
 * may change the schema, when the application's may not. Give {@link layer}
 * `{ migrate: false }` then.
 *
 * They are Effect's migrations, not one of the modules that
 * effect-biz-sql's `Migrator` runs, and are recorded in tables of their own.
 */
export const layerMigrations: Layer.Layer<
  never,
  UnsupportedDatabase,
  SqlClient.SqlClient | Dialect.Dialect
> = Layer.unwrap(
  Effect.map(supported(), (options) =>
    Layer.merge(
      SqlMessageStorage.layerMigrations(options),
      SqlRunnerStorage.layerMigrations(options),
    ),
  ),
);

/** How {@link layer} runs. */
export interface Options {
  /** Whether to run {@link layerMigrations} first. Default `true`. */
  readonly migrate?: boolean;
  /**
   * Effect's cluster settings, over its defaults. `entityMessagePollInterval`
   * (10 seconds) is how late a timer may be.
   */
  readonly sharding?: Partial<ShardingConfig.ShardingConfig["Service"]>;
}

/**
 * The durable engine on the current database. Build it once, in the process
 * that runs the workflows, and leave it running: it is what wakes a workflow
 * when its timer is due.
 *
 * On Postgres it holds one connection of the pool for as long as it runs, so
 * the pool needs at least two.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Schema } from "effect";
 * import { Activity } from "effect/workflow";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Testing from "@thomasfosterau/effect-biz-sql/Testing";
 * import * as Engine from "@thomasfosterau/effect-biz-workflow/Engine";
 * import * as TenantWorkflow from "@thomasfosterau/effect-biz-workflow/TenantWorkflow";
 * import * as WorkflowScope from "@thomasfosterau/effect-biz-workflow/WorkflowScope";
 *
 * const Count = TenantWorkflow.make("example.count", {
 *   payload: { text: Schema.String },
 *   idempotencyKey: ({ text }) => text,
 *   success: Schema.Int,
 * });
 *
 * const layer = TenantWorkflow.toLayer(Count, ({ text }) =>
 *   Activity.make({ name: "count", success: Schema.Int, execute: Effect.succeed(text.length) }),
 * ).pipe(Layer.provideMerge(Engine.layer()), Layer.provide(Testing.layerSqlite));
 *
 * const scope = new WorkflowScope.WorkflowScope({
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   companyId: Option.none(),
 *   actor: new DomainEvent.ActorRef({ kind: "user", id: "sam" }),
 *   startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *   correlationId: "request-1",
 * });
 *
 * const program = Count.execute({ scope, text: "five!" });
 * Effect.runPromise(program.pipe(Effect.provide(layer))).then(console.log); // 5
 * ```
 */
export const layer = (
  options: Options = {},
): Layer.Layer<
  WorkflowEngine.WorkflowEngine,
  UnsupportedDatabase,
  SqlClient.SqlClient | Dialect.Dialect
> => {
  const engine = Layer.unwrap(
    Effect.map(supported(), (naming) =>
      ClusterWorkflowEngine.layer.pipe(
        Layer.provide(Sharding.layer),
        Layer.provide(Runners.layerNoop),
        Layer.provide([
          SqlMessageStorage.layerStorage(naming),
          Layer.orDie(SqlRunnerStorage.layerStorage(naming)),
          RunnerHealth.layerNoop,
        ]),
        Layer.provide([ShardingConfig.layer(options.sharding), Digest.layerWebCrypto]),
      ),
    ),
  );
  return (options.migrate ?? true) ? engine.pipe(Layer.provide(layerMigrations)) : engine;
};
