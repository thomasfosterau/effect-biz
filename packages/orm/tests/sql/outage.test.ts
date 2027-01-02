import { expect } from "vite-plus/test";
import { describe, it, layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import * as Dialect from "../../src/sql/Dialect.ts";
import { isOutage } from "../../src/sql/internal/sqlFailure.ts";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Testing from "../../src/sql/Testing.ts";
import { newWidget, widgetFields, Widgets, widgetsLayer } from "./widgets.ts";

const unavailable = new BizError.Unavailable({ service: "Database" });

const refused = new SqlError.SqlError({
  reason: new SqlError.ConnectionError({ cause: new Error("connect ECONNREFUSED") }),
});

/** A client whose every connection is refused. */
const downClient = Layer.effect(
  SqlClient.SqlClient,
  SqlClient.make({
    acquirer: Effect.fail(refused),
    compiler: Statement.makeCompilerSqlite(),
    driver: "sqlite-node",
    spanAttributes: [],
  }),
).pipe(Layer.provide(Reactivity.layer));

const down = Layer.merge(widgetsLayer, Id.layerSequential).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Dialect.layer),
  Layer.provideMerge(downClient),
);

const asTenant = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-0000-7000-9000-000000000001")),
    Actor.withActor(Actor.system("outage")),
  );

const unknown = (cause: unknown) =>
  new SqlError.SqlError({ reason: new SqlError.UnknownError({ cause }) });

layer(down)("a database that cannot be reached", (it) => {
  it.effect("fails every read and write of a repository with Unavailable", () =>
    Effect.gen(function* () {
      const widgets = yield* Widgets;
      const widget = yield* newWidget(widgetFields(1));
      expect(yield* Effect.flip(widgets.get(widget.id))).toEqual(unavailable);
      expect(yield* Effect.flip(widgets.getMany([widget.id]))).toEqual(unavailable);
      expect(yield* Effect.flip(widgets.find({}))).toEqual(unavailable);
      expect(yield* Effect.flip(widgets.insert(widget))).toEqual(unavailable);
      expect(yield* Effect.flip(widgets.update(widget))).toEqual(unavailable);
    }).pipe(asTenant),
  );

  it.effect("fails a command at commit with Unavailable, without running it again", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const committer = yield* SqlUnitOfWork.Committer;
      const runs = yield* Ref.make(0);
      const failure = yield* Effect.flip(
        UnitOfWork.transaction(
          Effect.andThen(
            Ref.update(runs, (count) => count + 1),
            SqlUnitOfWork.stage(committer, SqlUnitOfWork.unguarded(sql`SELECT 1`)),
          ),
        ),
      );
      expect(failure).toEqual(unavailable);
      expect(yield* Ref.get(runs)).toBe(1);
    }),
  );
});

/** D1's batch commit, over a D1 whose every batch fails with this message. */
const failingBatch = (message: string) =>
  SqlUnitOfWork.layerBatch().pipe(
    Layer.provide(
      Layer.succeed(SqlUnitOfWork.Batch, { run: () => Effect.fail(unknown(new Error(message))) }),
    ),
    Layer.provideMerge(Testing.layerSqlite),
  );

const commitOne = Effect.fn("commitOne")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  yield* committer.commit([SqlUnitOfWork.unguarded(sql`SELECT 1`)]);
});

layer(failingBatch("D1_ERROR: Network connection lost."))("a D1 batch in an outage", (it) => {
  it.effect("fails with Unavailable", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(commitOne())).toEqual(unavailable);
    }),
  );
});

layer(failingBatch("D1_ERROR: no such table: widgets"))("a D1 batch of bad SQL", (it) => {
  it.effect("is a defect", () =>
    Effect.gen(function* () {
      expect(Exit.hasDies(yield* Effect.exit(commitOne()))).toBe(true);
    }),
  );
});

describe("isOutage", () => {
  it.each([
    ["an authentication failure", new SqlError.AuthenticationError({ cause: "28P01" }), true],
    ["a deadlock", new SqlError.DeadlockError({ cause: "40P01" }), true],
    ["bad SQL", new SqlError.SqlSyntaxError({ cause: "42601" }), false],
    ["a broken constraint", new SqlError.ConstraintError({ cause: "23514" }), false],
    ["a missing privilege", new SqlError.AuthorizationError({ cause: "42501" }), false],
  ])("%s: %s", (_, reason, expected) => {
    expect(isOutage(new SqlError.SqlError({ reason }))).toBe(expected);
  });

  it.each([
    ["Postgres out of connections", { code: "53300" }, true],
    ["Postgres shutting down", { code: "57P01" }, true],
    ["bad input to Postgres", { code: "22P02" }, false],
    ["D1 overloaded", new Error("D1_ERROR: D1 DB is overloaded. Too many requests queued."), true],
    ["D1 out of CPU", new Error("D1 DB exceeded its CPU time limit and was reset."), true],
    ["SQLite's own error", new Error('near "SELEC": syntax error'), false],
    ["a cause with nothing to read", "?", false],
  ])("an unclassified error, %s: %s", (_, cause, expected) => {
    expect(isOutage(unknown(cause))).toBe(expected);
  });
});
