import { layer } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as ReplenishmentRunner from "../../src/purchasing/ReplenishmentRunner.ts";
import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
import { tenant } from "../../../core/tests/catalogue/fixtures.ts";
import { engine } from "../../../core/tests/workflow/sql.ts";
import { inCompany, newRange, quantity, servicesOver, show } from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

/** Runs the plan of a day twice, and that of the next once, and gives what is then suggested. */
const plans = Effect.fn("plans")(function* () {
  const replenishment = yield* Replenishment.Replenishment;
  const { mug } = yield* newRange();
  const companyId = yield* Tenancy.currentCompany;
  const scope = new WorkflowScope.WorkflowScope({
    tenantId: tenant,
    companyId: Option.some(companyId),
    actor: new DomainEvent.ActorRef({ kind: "system", id: "planner" }),
    startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
    correlationId: "planning",
  });
  const plan = (run: string) =>
    ReplenishmentWorkflow.Replenish.execute({ scope, companyId, run, source: "replenishment" });
  const open = Effect.map(replenishment.find({ eq: { status: "open" } }), ({ items }) =>
    Array.map(items, (each) => [each.run, show(each.quantity)]),
  );
  // What is needed changes from one look at the stock to the next.
  let looks = 0;
  const needs = ReplenishmentWorkflow.ReplenishmentNeeds.of({
    needs: () =>
      Effect.sync(() => {
        looks += 1;
        return [
          { variantId: mug.variantId, warehouseId: "SYD", quantity: quantity(String(looks)) },
        ];
      }),
  });
  const host = ReplenishmentRunner.layer.pipe(
    Layer.provide(Layer.succeed(ReplenishmentWorkflow.ReplenishmentNeeds, needs)),
  );
  yield* Layer.build(host);
  yield* plan("1970-01-01");
  yield* plan("1970-01-01");
  const first = yield* open;
  yield* plan("1970-01-02");

  return [first, yield* open];
}, Effect.scoped);

const suggested = [[["1970-01-01", "1 EA"]], [["1970-01-02", "2 EA"]]];

const live = { buildPerTest: true, excludeTestServices: true };

const onSqlite = engine.pipe(
  Layer.provideMerge(servicesOver(storesIn(sqlite.database))),
  Layer.provideMerge(sqlite.database),
);

layer(onSqlite, live)("planning on SQLite", (it) => {
  it.effect("suggests once for each run", () =>
    Effect.map(inCompany(plans()), (found) => expect(found).toEqual(suggested)),
  );
});
