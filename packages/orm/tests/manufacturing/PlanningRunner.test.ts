/** Integration: the workflow of planning a warehouse, on the engine that runs on SQLite. */
import { layer } from "@effect/vitest";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningWorkflow from "@thomasfosterau/effect-biz/manufacturing/PlanningWorkflow";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import { tenant } from "../../../core/tests/catalogue/fixtures.ts";
import * as PlanningRunner from "../../src/manufacturing/PlanningRunner.ts";
import { sqlite } from "../databases.ts";
import { amountOf, need } from "../inventory/fixtures.ts";
import { engine } from "../workflow/sql.ts";
import { inCompany, servicesOn } from "./orderFixtures.ts";
import { newWorkshop } from "./planningFixtures.ts";

const host = PlanningRunner.layer.pipe(
  Layer.provideMerge(engine),
  Layer.provideMerge(servicesOn(sqlite.database)),
  Layer.provideMerge(sqlite.database),
);

layer(host, { buildPerTest: true, excludeTestServices: true })("planning on a schedule", (it) => {
  it.effect("plans a warehouse and applies the plan, once for each run", () =>
    Effect.gen(function* () {
      const { warehouse, table } = yield* newWorkshop();
      const { id: warehouseId } = warehouse;
      const companyId = yield* Tenancy.currentCompany;
      const scope = new WorkflowScope.WorkflowScope({
        tenantId: tenant,
        companyId: Option.none(),
        actor: new DomainEvent.ActorRef({ kind: "system", id: "scheduler" }),
        startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
        correlationId: "planning",
      });
      const plan = (run: string) =>
        PlanningWorkflow.Plan.execute({ scope, companyId, warehouseId, run });
      const found = Effect.fnUntraced(function* () {
        const runs = yield* Planning.Planning.use((planning) =>
          planning.find({ eq: { warehouseId } }),
        );
        const orders = yield* WorkOrders.WorkOrders.use((each) =>
          each.find({ eq: { warehouseId } }),
        );

        return [
          runs.items.length,
          Array.map(orders.items, ({ quantity }) => amountOf(quantity)),
        ] as const;
      });
      yield* need(warehouse, { variantId: table }, "SO-1", "10");
      yield* plan("1970-01-01");
      yield* plan("1970-01-01");
      expect(yield* found()).toEqual([1, ["10"]]);

      yield* need(warehouse, { variantId: table }, "SO-1", "12");
      yield* plan("1970-01-02");
      expect(yield* found()).toEqual([2, ["12"]]);
    }).pipe(inCompany),
  );
});
