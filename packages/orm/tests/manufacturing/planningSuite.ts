import { layer } from "@effect/vitest";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import {
  amountOf,
  configure,
  day,
  decimal,
  need,
  newProduct,
  newWarehouse,
  quantity,
  receive,
  refusalOf,
  takeEvents,
  type What,
} from "../inventory/fixtures.ts";
import { newSupplier, sells } from "../purchasing/fixtures.ts";
import { asLee } from "../sales/fixtures.ts";
import { newCentre, newMade } from "./fixtures.ts";
import { billFor, inCompany, lee, leePlans, routingFor, servicesOn } from "./orderFixtures.ts";

const same = Schema.toEquivalence(PlanningRun.PlanningRun);

/** Has a purchase order bring some of a variant. */
const expectOrder = Effect.fnUntraced(function* (
  { id: warehouseId }: { readonly id: IncomingStock.SupplyLine["warehouseId"] },
  { variantId }: What,
  documentId: string,
  amount: string,
  on: string,
) {
  const arrivals = yield* Arrivals.Arrivals;
  yield* arrivals.expect({
    companyId: yield* Tenancy.currentCompany,
    supply: "purchase-order",
    documentId,
    lines: [
      {
        lineId: "1",
        variantId,
        quantity: quantity(amount),
        warehouseId,
        expectedOn: day(on),
      },
    ],
  });
});

/** Tables of a top and four legs, of which a day cuts ten and another puts them together. */
const newWorkshop = Effect.fnUntraced(function* () {
  yield* configure();
  const warehouse = yield* newWarehouse("SYD");
  const table = yield* newMade("Table");
  const top = yield* newProduct("Top");
  const leg = yield* newProduct("Leg");
  const supplier = yield* newSupplier("Timber Pty Ltd");
  const other = yield* newSupplier("Mill Pty Ltd");
  yield* sells(supplier, top, "40", { leadTimeDays: 5, isPreferred: true });
  yield* sells(other, top, "30", { leadTimeDays: 9 });
  yield* sells(supplier, leg, "4", { leadTimeDays: 3 });
  const saw = yield* newCentre("SAW");
  const bench = yield* newCentre("BENCH");
  const bill = yield* billFor(table, [
    { variantId: top.variantId, quantity: quantity("1"), operation: "CUT" },
    { variantId: leg.variantId, quantity: quantity("4"), operation: "ASSEMBLE" },
  ]);
  yield* routingFor(table, [
    { code: "CUT", workCentreId: saw, runMinutes: decimal("480") },
    { code: "ASSEMBLE", workCentreId: bench, runMinutes: decimal("480") },
  ]);
  const names = HashMap.make([table, "table"], [top.variantId, "top"], [leg.variantId, "leg"]);
  /** Plans the warehouse, and gives each line as a planner would read it, the soonest first. */
  const plan = Effect.fnUntraced(function* (query: PlanningRun.PlanLineQuery = {}) {
    const planning = yield* Planning.Planning;
    const { id } = yield* planning.run({ warehouseId: warehouse.id });
    const { items } = yield* planning.lines(id, { sort: [{ field: "actBy" }], ...query });

    return Array.map(items, ({ actBy, kind, quantity: amount, variantId, neededOn, isLate }) =>
      [
        `${actBy.slice(5)} ${kind} ${amountOf(amount)}`,
        Option.getOrElse(HashMap.get(names, variantId), () => "something else"),
        ...Option.toArray(Option.map(neededOn, (on) => `for ${on.slice(5)}`)),
        ...(isLate ? ["late"] : []),
      ].join(" "),
    );
  });

  return { warehouse, table, top, leg, bill, plan };
});

/** Every rule of stored planning runs, on one database. */
export const planningSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(servicesOn(database), { buildPerTest: true })(`planning runs, ${name}`, (it) => {
    it.effect("plans from what is promised, there and ordered, and keeps the plan", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const planning = yield* Planning.Planning;
        const { warehouse, table, leg, plan, bill } = yield* newWorkshop();
        yield* need(warehouse, { variantId: table }, "SO-1", "10", {
          requestedOn: day("1970-01-15"),
        });
        yield* receive(warehouse, leg, "15");
        yield* expectOrder(warehouse, leg, "PO-1", "5", "1970-01-20");
        yield* takeEvents(PlanningRunEvent);

        // Lee may do nothing with the stock.
        const run = yield* planning.run({ warehouseId: warehouse.id }).pipe(asLee);
        expect([run.on, run.counts]).toEqual([
          "1970-01-01",
          { make: 1, buy: 2, expedite: 1, defer: 0, cancel: 0, unplanned: 0, late: 0 },
        ]);
        expect(
          Array.map(yield* takeEvents(PlanningRunEvent), ({ type, payload }) => [type, payload]),
        ).toEqual([[PlanningRunEvent.Completed.type, PlanningRunEvent.payloadOf(run)]]);
        expect(same(yield* planning.get(run.id), run)).toBe(true);
        expect(
          Array.map(
            (yield* planning.find({ eq: { warehouseId: warehouse.id } })).items,
            ({ id }) => id,
          ),
        ).toEqual([run.id]);

        expect(yield* plan()).toEqual([
          "01-09 buy 10 top for 01-14",
          "01-12 buy 20 leg for 01-15",
          "01-14 make 10 table for 01-15",
          "01-15 expedite 5 leg for 01-15",
        ]);
        expect(
          yield* plan({ in: { kind: ["buy"] }, range: { actBy: { lte: day("1970-01-09") } } }),
        ).toEqual(["01-09 buy 10 top for 01-14"]);
        const { items } = yield* planning.lines(run.id, { in: { kind: ["make", "expedite"] } });
        expect(
          Array.map(items, ({ billOfMaterialsId, supply }) => [billOfMaterialsId, supply]),
        ).toEqual(
          expect.arrayContaining([
            [Option.some(bill.id), Option.none()],
            [
              Option.none(),
              Option.some({ kind: "purchase-order", documentId: "PO-1", lineId: "1" }),
            ],
          ]),
        );
      }).pipe(inCompany),
    );

    it.effect("needs the same of what a work order takes, planned or released", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table, plan } = yield* newWorkshop();
        yield* need(warehouse, { variantId: table }, "SO-1", "10", {
          requestedOn: day("1970-01-15"),
        });
        const toBuy = ["01-09 buy 10 top for 01-14", "01-12 buy 40 leg for 01-15"];
        expect(yield* plan()).toEqual([...toBuy, "01-14 make 10 table for 01-15"]);

        const { id } = yield* orders.create({
          variantId: table,
          warehouseId: warehouse.id,
          quantity: quantity("10"),
          dueOn: day("1970-01-15"),
        });
        expect(yield* plan()).toEqual(toBuy);
        yield* orders.release(id);
        expect(yield* plan()).toEqual(toBuy);
      }).pipe(inCompany),
    );

    it.effect("keeps to the warehouse's replenishment rules, and plans no other warehouse", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const rules = yield* ReplenishmentRules.ReplenishmentRules;
        const { warehouse, top, leg, plan } = yield* newWorkshop();
        const melbourne = yield* newWarehouse("MEL");
        yield* need(melbourne, top, "SO-1", "3");
        yield* rules.create({
          warehouseId: warehouse.id,
          variantId: leg.variantId,
          policy: { _tag: "MinMax", min: decimal("8"), max: decimal("20") },
        });
        yield* receive(warehouse, leg, "6");
        expect(yield* plan()).toEqual(["01-01 buy 14 leg for 01-01 late"]);
      }).pipe(inCompany),
    );

    it.effect("plans only the company's own, and shows another tenant's to nobody", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const planning = yield* Planning.Planning;
        const { warehouse } = yield* newWorkshop();
        const run = yield* planning.run({ warehouseId: warehouse.id });
        const closed = yield* newWarehouse("OLD");
        yield* Warehouses.Warehouses.use((warehouses) => warehouses.archive(closed.id));
        const elsewhere = Effect.all(
          [
            refusalOf(planning.run({ warehouseId: warehouse.id })),
            refusalOf(planning.run({ warehouseId: closed.id })),
          ],
          { concurrency: 1 },
        );
        expect(yield* elsewhere.pipe(inCompany)).toEqual([
          "manufacturing.warehouse",
          "manufacturing.warehouse",
        ]);
        expect(yield* refusalOf(planning.run({ warehouseId: closed.id }))).toBe(
          "manufacturing.warehouse",
        );
        const missing = PlanningRun.PlanningRunId.make("0190a6e4-1c2d-7abc-8def-0000000000ff");
        expect([
          yield* refusalOf(planning.lines(missing)),
          yield* refusalOf(planning.lines(run.id)),
        ]).toEqual(["NotFound", "Accepted"]);
      }).pipe(inCompany),
    );
  });

  layer(servicesOn(database, [lee, leePlans]), { buildPerTest: true })(
    `planning runs that inventory answers nothing, ${name}`,
    (it) => {
      it.effect("are unavailable, not forbidden to whoever plans", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const planning = yield* Planning.Planning;
          const { id: warehouseId } = yield* newWarehouse("SYD");
          expect(yield* refusalOf(planning.run({ warehouseId }).pipe(asLee))).toBe("Unavailable");
        }).pipe(inCompany),
      );
    },
  );
};
