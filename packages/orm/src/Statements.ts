/**
 * effect-orm queries as the statements of effect-biz's unit of work.
 *
 * effect-orm's own `db.batch` and `db.transaction` are not used to write:
 * neither can refuse a commit when a version-guarded update writes no row
 * on D1. A query is staged into core's `SqlUnitOfWork` instead, which
 * commits a command's writes, its events and its numbers as one batch and
 * checks every guard.
 *
 * See {@link statement} for an example.
 *
 * @module
 */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import type { QueryError } from "@thomasfosterau/effect-orm/Connection";
import { type Expr, sql as expression } from "@thomasfosterau/effect-orm/Expr";
import type { ReturningQuery } from "@thomasfosterau/effect-orm/Query";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** An effect-orm query: a select, an insert, an update or a delete, with or without `returning`. */
export type Query = Pick<ReturningQuery<unknown>, "toFragment">;

/**
 * A query as a statement, to stage with `SqlUnitOfWork.guarded` or
 * `unguarded`, or to give a repository's `alongside`. A value that is not
 * its column's type is a defect.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
 * import * as Statements from "@thomasfosterau/effect-biz-orm/Statements";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
 * import * as Client from "@thomasfosterau/effect-orm/Client";
 * import * as Database from "@thomasfosterau/effect-orm/Database";
 *
 * const program = Effect.gen(function* () {
 *   const tags = yield* Tables.make((declare) =>
 *     declare.table("tags", { label: declare.text(Schema.String) }),
 *   );
 *   const db = yield* Client.make(Database.make("notes", { tags }));
 *   yield* db.sql`CREATE TABLE effect_biz_tags (label text NOT NULL)`;
 *   const committer = yield* SqlUnitOfWork.Committer;
 *   const insert = yield* Statements.statement(db.insert(tags).values({ label: "rent" }));
 *   yield* committer.commit([SqlUnitOfWork.unguarded(insert)]);
 *   return yield* Statements.read(db.select().from(tags));
 * });
 *
 * const layer = SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite));
 * Effect.runPromise(program.pipe(Effect.provide(layer))).then(console.log); // [{ label: "rent" }]
 * ```
 */
export const statement = (
  query: Query,
): Effect.Effect<Statement.Statement<object>, never, SqlClient.SqlClient> =>
  Effect.zipWith(
    Effect.service(SqlClient.SqlClient),
    Effect.orDie(query.toFragment()),
    (sql, fragment) => sql<object>`${fragment}`,
  );

/** How many parameters D1 allows a statement, the fewest of the dialects. */
const maxParameters = 100;

/**
 * The inserts of `rows` into `table`, such as the lines of a document, each
 * of as many rows as D1's limit of 100 parameters allows; `insert` is the
 * query of one of them: `(some) => db.insert(lines).values(some)`.
 */
export const insertAll = <T extends Table.AnyTable>(
  table: T,
  rows: ReadonlyArray<Table.Insert<T>>,
  insert: (rows: Array.NonEmptyReadonlyArray<Table.Insert<T>>) => Query,
): Effect.Effect<ReadonlyArray<Statement.Statement<object>>, never, SqlClient.SqlClient> =>
  Effect.forEach(
    Array.chunksOf(
      rows,
      Math.max(1, Math.floor(maxParameters / Record.size(Table.getColumns(table)))),
    ),
    (chunk) => statement(insert(chunk)),
    { concurrency: 1 },
  );

/**
 * Runs a query that reads: a database that can't be reached is
 * `Unavailable`, as it is of a repository, and any other failure (a row that
 * does not decode, a missing table) is a defect.
 */
export const read = <A, R>(
  query: Effect.Effect<A, QueryError, R>,
): Effect.Effect<A, BizError.Unavailable, R> =>
  query.pipe(
    Effect.catch((error) =>
      Predicate.isTagged(error, "SqlError") ? StorageInternal.raise(error) : Effect.die(error),
    ),
  );

/**
 * The sum of a `wholeNumber` column, exactly: read as text, since a driver
 * may return an integer as a `number`. 0 when there are no rows. Money is
 * added up as minor units with it, on every dialect; a decimal kept as text
 * is not added up exactly by SQLite or D1.
 */
export const sum = <N extends string>(column: Expr<bigint, N>): Expr<bigint, N> =>
  expression`CAST(COALESCE(SUM(${column}), 0) AS text)`.as(Schema.BigIntFromString);
