/** Integration: what an applied plan says to buy becomes suggestions of purchasing. */
import { layer } from "@effect/vitest";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as LookUp from "../../src/LookUp.ts";
import * as PurchasingLink from "../../src/manufacturing/PurchasingLink.ts";
import { sqlite } from "../databases.ts";
import { amountOf, day, need, quantity, takeEvents } from "../inventory/fixtures.ts";
import { boApproves, handleAll } from "../purchasing/fixtures.ts";
import { inCompany, planner, runner, servicesOn } from "./orderFixtures.ts";
import { newWorkshop } from "./planningFixtures.ts";

const policies = [...runner, ...planner, ...LookUp.policies([PurchasingLink.lookUp])];

layer(servicesOn(sqlite.database, policies), { buildPerTest: true })("what a plan buys", (it) => {
  it.effect("is suggested, less what is being bought already", () =>
    Effect.gen(function* () {
      const planning = yield* Planning.Planning;
      const replenishment = yield* Replenishment.Replenishment;
      const orders = yield* PurchaseOrders.PurchaseOrders;
      const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
      const { warehouse, table, top, leg, supplier } = yield* newWorkshop();
      const { id: warehouseId } = warehouse;
      const subscriber = yield* PurchasingLink.requestPurchases;
      const applied = Effect.flatMap(planning.run({ warehouseId }), ({ id }) => planning.apply(id));
      const open = Effect.map(replenishment.find({ eq: { status: "open" } }), ({ items }) =>
        Array.map(items, ({ variantId, quantity: amount, neededBy, source }) =>
          Array.join(
            [
              source,
              amountOf(amount),
              variantId === top.variantId ? "top" : "leg",
              Option.getOrElse(neededBy, () => "at once"),
            ],
            " ",
          ),
        ).toSorted(),
      );
      const suggested = Effect.andThen(applied, Effect.andThen(handleAll(subscriber), open));
      yield* need(warehouse, { variantId: table }, "SO-1", "10", {
        requestedOn: day("1970-01-15"),
      });
      expect(yield* suggested).toEqual([
        "planning 10 top 1970-01-14",
        "planning 40 leg 1970-01-15",
      ]);

      yield* boApproves(PurchaseOrder.ENTITY, "1000");
      const deliverTo = { _tag: "Warehouse" as const, warehouseId };
      const draft = yield* orders.create({
        supplierId: supplier,
        deliverTo,
        lines: [
          { variantId: leg.variantId, quantity: quantity("15") },
          { variantId: top.variantId, quantity: quantity("10") },
        ],
      });
      yield* requisitions.create({
        deliverTo,
        lines: [{ variantId: leg.variantId, quantity: quantity("1", "DZN") }],
      });
      // Somebody buys these for another warehouse.
      yield* requisitions.create({
        deliverTo: { _tag: "Warehouse", warehouseId: "elsewhere" },
        lines: [{ variantId: leg.variantId, quantity: quantity("9") }],
      });
      expect(yield* suggested).toEqual(["planning 13 leg 1970-01-15"]);

      // The plan was made before it was sent, and so does not know of it.
      yield* TestClock.adjust("1 minute");
      const { id } = yield* planning.run({ warehouseId });
      yield* TestClock.adjust("1 minute");
      yield* orders.submit(draft.id);
      yield* orders.send(draft.id);
      yield* planning.apply(id);
      yield* handleAll(subscriber);
      expect(yield* open).toEqual(["planning 13 leg 1970-01-15"]);
    }).pipe(inCompany),
  );

  it.effect("is not what an earlier plan said, when that is heard of last", () =>
    Effect.gen(function* () {
      const planning = yield* Planning.Planning;
      const { warehouse, top } = yield* newWorkshop();
      const subscriber = yield* PurchasingLink.requestPurchases;
      const applied = Effect.fnUntraced(function* (amount: string) {
        yield* need(warehouse, top, "SO-1", amount);
        const { id } = yield* planning.run({ warehouseId: warehouse.id });
        yield* planning.apply(id);
        const [event] = yield* takeEvents({ Applied: PlanningRunEvent.Applied });
        return yield* Effect.orDie(Effect.fromOption(Option.fromUndefinedOr(event)));
      });
      const first = yield* applied("3");
      const second = yield* applied("5");
      yield* subscriber.handle(second);
      yield* subscriber.handle(first);
      const { items } = yield* Replenishment.Replenishment.use((each) =>
        each.find({ eq: { status: "open" } }),
      );
      expect(Array.map(items, ({ quantity: amount }) => amountOf(amount))).toEqual(["5"]);
    }).pipe(inCompany),
  );
});
