/**
 * A `SqlClient` that tells Postgres which tenant each statement is for.
 *
 * The setting lasts for one transaction, so it is made in the transaction of
 * the statement itself, in the same round trip. It is made before every
 * statement, also in a longer transaction: a savepoint's rollback undoes it,
 * and the tenant can change between two statements.
 *
 * @internal
 */

import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import type * as SqlError from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

/** The setting that holds the tenant's id: empty for none. */
export const tenantSetting = "effect_biz.tenant_id";

/** The setting that is `on` for what works across tenants. */
export const acrossSetting = "effect_biz.across_tenants";

/** Whether the statements that run are for every tenant. */
export const AcrossTenants: Context.Reference<boolean> = Context.Reference<boolean>(
  "@effect-biz/orm/sql/RowSecurity/AcrossTenants",
  { defaultValue: () => false },
);

/** What the outer statement did already, its transformer and its span, is not done again. */
const once = <A>(effect: Effect.Effect<A, SqlError.SqlError>) =>
  effect.pipe(
    Effect.provideService(Statement.CurrentTransformer, undefined),
    Effect.withTracerEnabled(false),
  );

/** The client, with the caller's tenant set for every statement that it runs. */
export const make = (base: SqlClient.SqlClient): SqlClient.SqlClient => {
  const plain = base.withoutTransforms();

  /** Sets both, as a transaction may have set either for another statement. */
  const setting = Effect.contextWith((context: Context.Context<never>) =>
    Effect.succeed(
      plain`SELECT set_config(${tenantSetting}, ${Option.match(
        Context.getOption(context, Tenancy.TenantContext),
        { onNone: () => "", onSome: ({ tenantId }) => tenantId },
      )}, true), set_config(${acrossSetting}, ${Context.get(context, AcrossTenants) ? "on" : ""}, true)`,
    ),
  );

  /** In the open transaction, or in one of its own. */
  const within = <A>(
    effect: Effect.Effect<A, SqlError.SqlError>,
  ): Effect.Effect<A, SqlError.SqlError> =>
    Effect.flatMap(
      Effect.serviceOption(base.transactionService),
      Option.match({
        onNone: () => base.withTransaction(effect),
        onSome: () => effect,
      }),
    );

  const rowsOf = (statement: Statement.Statement<object>) =>
    once(
      Effect.flatMap(setting, (set) => {
        const batch = Effect.map(base.batch([set, statement]), ([, rows]) => rows);
        // The `pg` driver's batch is a transaction, and one round trip.
        return base.driver === "pg" ? batch : within(batch);
      }),
    );

  const after = <A>(effect: Effect.Effect<A, SqlError.SqlError>) =>
    once(Effect.flatMap(setting, (set) => within(Effect.andThen(set, effect))));

  const execute: SqlConnection.Connection["execute"] = (sql, params, transformRows) =>
    rowsOf((transformRows === undefined ? plain : base).unsafe(sql, params));

  const connection: SqlConnection.Connection = {
    execute,
    executeRaw: (sql, params) => after(plain.unsafe(sql, params).raw),
    // Read whole: a cursor would need a transaction that stays open between its rows.
    executeStream: (sql, params, transformRows) =>
      Stream.fromIterableEffect(execute(sql, params, transformRows)),
    executeValues: (sql, params) => after(plain.unsafe(sql, params).values),
    executeValuesUnprepared: (sql, params) => after(plain.unsafe(sql, params).valuesUnprepared),
    executeUnprepared: (sql, params, transformRows) =>
      after((transformRows === undefined ? plain : base).unsafe(sql, params).unprepared),
  };

  const compilerOf = (client: SqlClient.SqlClient): Statement.Compiler => ({
    dialect: "pg",
    compile: (statement, withoutTransform) => client`${statement}`.compile(withoutTransform),
    get withoutTransform() {
      return compilerOf(plain);
    },
  });

  /** `batch` of a client, whose statements are compiled, and their rows transformed, by that client. */
  const batchOf = (client: SqlClient.SqlClient) => {
    const run = (statements: ReadonlyArray<Statement.Statement<object>>) =>
      Effect.flatMap(setting, (set) => {
        const batch = Effect.map(
          client.batch([set, ...Array.map(statements, (each) => client<object>`${each}`)]),
          Array.drop(1),
        );
        return base.driver === "pg" ? batch : within(batch);
      });
    // SAFETY: one result for each statement, in order, as `batch` gives them.
    return run as SqlClient.SqlClient["batch"];
  };

  const clientOf = (
    client: SqlClient.SqlClient,
    transformRows: Parameters<typeof Statement.make>[3],
  ): SqlClient.SqlClient => {
    const statement = Statement.make(
      Effect.succeed(connection),
      compilerOf(client),
      [["db.system.name", "postgresql"]],
      transformRows,
    );
    // What runs no statement is the host's client's own, its transactions included.
    const made: SqlClient.SqlClient = Object.assign(statement, {
      ...client,
      ...statement,
      batch: batchOf(client),
      withoutTransforms: () => clientOf(plain, undefined),
    });
    return Object.assign(made, { safe: made });
  };
  return clientOf(base, identity);
};
