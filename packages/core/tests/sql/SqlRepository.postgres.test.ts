import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import { guard, services } from "./postgres.ts";
import { suites } from "./suite.ts";

suites({ name: "Postgres", database: services, buildPerTest: false, guard });

/** A command that writes nothing but these statements, and how many times it ran. */
const counted = (statements: ReadonlyArray<Statement.Statement<object>>) =>
  Effect.gen(function* () {
    const committer = yield* SqlUnitOfWork.Committer;
    const runs = yield* Ref.make(0);
    const result = yield* Effect.result(
      UnitOfWork.transaction(
        Effect.andThen(
          Ref.update(runs, (count) => count + 1),
          Effect.forEach(
            statements,
            (statement) => SqlUnitOfWork.stage(committer, SqlUnitOfWork.unguarded(statement)),
            { concurrency: 1, discard: true },
          ),
        ),
      ),
    );

    return { result, runs: yield* Ref.get(runs) };
  });

layer(services, { excludeTestServices: true })("a commit that Postgres refuses", (it) => {
  it.effect("is Unavailable, and not run again, when the session ends mid-commit", (ctx) =>
    Effect.gen(function* () {
      yield* guard(ctx);
      const sql = yield* SqlClient.SqlClient;
      const { result, runs } = yield* counted([
        sql`SELECT pg_terminate_backend(pg_backend_pid())`,
        sql`SELECT 1`,
      ]);
      expect(result).toEqual(Result.fail(new BizError.Unavailable({ service: "Database" })));
      expect(runs).toBe(1);
    }),
  );

  it.effect("is run again when it was the victim of a deadlock", (ctx) =>
    Effect.gen(function* () {
      yield* guard(ctx);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE IF EXISTS deadlocks`;
      yield* sql`CREATE TABLE deadlocks (id text PRIMARY KEY, writes integer NOT NULL)`;
      yield* sql`INSERT INTO deadlocks (id, writes) VALUES ('a', 0), ('b', 0)`;
      const write = (id: string) => sql`UPDATE deadlocks SET writes = writes + 1 WHERE id = ${id}`;
      // Each holds its first row for long enough that the other holds its own.
      const both = yield* Effect.all(
        [
          counted([write("a"), sql`SELECT pg_sleep(0.3)`, write("b")]),
          counted([write("b"), sql`SELECT pg_sleep(0.3)`, write("a")]),
        ],
        { concurrency: "unbounded" },
      );
      expect(Array.map(both, ({ result }) => Result.isSuccess(result))).toEqual([true, true]);
      expect(
        Array.sort(
          Array.map(both, ({ runs }) => runs),
          Order.Number,
        ),
      ).toEqual([1, 2]);
      expect(yield* sql`SELECT id, writes FROM deadlocks ORDER BY id`).toEqual([
        { id: "a", writes: 2 },
        { id: "b", writes: 2 },
      ]);
      yield* sql`DROP TABLE deadlocks`;
    }),
  );
});
