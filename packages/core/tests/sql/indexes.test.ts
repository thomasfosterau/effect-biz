import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as SqlRepository from "../../src/sql/SqlRepository.ts";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Testing from "../../src/sql/Testing.ts";
import { allWidgets, tablesLayer, WidgetId, Widgets, widgetsLayer } from "./widgets.ts";

/** The SQL and parameters of the one statement `self` runs. */
const statementOf = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const seen = yield* Ref.make<ReadonlyArray<readonly [string, ReadonlyArray<unknown>]>>([]);
    yield* Effect.provideService(self, Statement.CurrentTransformer, (statement) =>
      Effect.as(Ref.update(seen, Array.append(statement.compile())), statement),
    );
    const statements = yield* Ref.get(seen);
    expect(statements.length).toBe(1);
    return yield* Effect.fromOption(Array.head(statements));
  });

/** SQLite's plan of the one statement `self` runs, a line per step. */
const planOf = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [text, params] = yield* statementOf(self);
    const steps = yield* sql.unsafe<{ readonly detail: string }>(
      `EXPLAIN QUERY PLAN ${text}`,
      params,
    );

    return Array.map(steps, (step) => step.detail).join("\n");
  });

const services = Layer.merge(widgetsLayer, tablesLayer).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite),
);

const asTenant = Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-0000-7000-9000-000000000001"));

layer(services, { buildPerTest: true })("the statements of a repository on SQLite", (it) => {
  it.effect("indexes let find read a page in order, without sorting the tenant's rows", () =>
    Effect.gen(function* () {
      const widgets = yield* Widgets;
      const byPrice = widgets.find({ sort: [{ field: "price" }] });
      expect(yield* planOf(byPrice)).toContain("USE TEMP B-TREE");
      const statements = yield* SqlRepository.indexes(allWidgets);
      yield* Effect.forEach(statements, (statement) => statement, { concurrency: 1 });
      expect(yield* planOf(byPrice)).toContain("USING INDEX widgets_price_idx (tenant_id=?)");
      const sorted = [
        byPrice,
        widgets.find({}),
        widgets.find({ sort: [{ field: "name" }] }),
        widgets.find({ sort: [{ field: "code" }] }),
      ];
      const plans = yield* Effect.forEach(sorted, planOf, { concurrency: 1 });
      expect(Array.filter(plans, (plan) => plan.includes("TEMP B-TREE"))).toEqual([]);
    }).pipe(asTenant),
  );

  it.effect("indexes only the fields asked for", () =>
    Effect.gen(function* () {
      const statements = yield* SqlRepository.indexes(allWidgets, ["code"]);
      expect(Array.map(statements, (statement) => statement.compile()[0])).toEqual([
        'CREATE INDEX IF NOT EXISTS "widgets_tenant_idx" ON "widgets" (tenant_id, id)',
        'CREATE INDEX IF NOT EXISTS "widgets_widget_code_idx" ON "widgets" (tenant_id, "widget_code", id)',
      ]);
    }),
  );

  it.effect("binds a list of any length as one parameter, within D1's limit of 100", () =>
    Effect.gen(function* () {
      const widgets = yield* Widgets;
      const ids = Array.makeBy(500, (index) =>
        WidgetId.make(`0190a6e4-0000-7000-8000-${index.toString(16).padStart(12, "0")}`),
      );
      const [, many] = yield* statementOf(widgets.getMany(ids));
      expect(many.length).toBe(2);
      const [, found] = yield* statementOf(widgets.find({ in: { id: ids } }));
      expect(found.length).toBeLessThan(100);
    }).pipe(asTenant),
  );
});
