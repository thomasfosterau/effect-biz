import { layer } from "@effect/vitest";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import type * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type * as Forecast from "@thomasfosterau/effect-biz/manufacturing/Forecast";
import * as ForecastEvent from "@thomasfosterau/effect-biz/manufacturing/ForecastEvent";
import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import * as LotSize from "@thomasfosterau/effect-biz/manufacturing/LotSize";
import * as LotSizeEvent from "@thomasfosterau/effect-biz/manufacturing/LotSizeEvent";
import * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningRun from "@thomasfosterau/effect-biz/manufacturing/PlanningRun";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import {
  amountOf,
  day,
  decimal,
  need,
  newProduct,
  newWarehouse,
  quantity,
  receive,
  refusalOf,
  takeEvents,
  unit,
  type What,
} from "../inventory/fixtures.ts";
import { asLee } from "../sales/fixtures.ts";
import { inCompany, lee, leePlans, servicesOn } from "./orderFixtures.ts";
import { newWorkshop } from "./planningFixtures.ts";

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

    it.effect("plans the work orders of a run, and makes them what the next one says", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const planning = yield* Planning.Planning;
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table, plan } = yield* newWorkshop();
        const companyId = yield* Tenancy.currentCompany;
        const applied = Effect.fnUntraced(function* () {
          const { id } = yield* planning.run({ warehouseId: warehouse.id });
          yield* planning.apply(id).pipe(asLee);
          const { items } = yield* orders.find({ eq: { warehouseId: warehouse.id } });

          return Array.map(
            items,
            (each) =>
              `${each.number} ${each.status} ${amountOf(each.quantity)} ${each.startsOn.slice(5)} to ${each.dueOn.slice(5)}`,
          );
        });
        yield* need(warehouse, { variantId: table }, "SO-1", "10", {
          requestedOn: day("1970-01-15"),
        });
        const once = yield* applied();
        expect(once).toEqual([expect.stringMatching(/ planned 10 01-14 to 01-15$/u)]);
        const { items } = yield* orders.find({ eq: { warehouseId: warehouse.id } });
        expect(
          Array.map(items, ({ origin, audit }) => [
            Option.map(origin, ({ kind }) => kind),
            audit.updatedBy,
            audit.version,
          ]),
        ).toEqual([[Option.some("planning"), Planning.NAME, 1]]);
        const [event] = yield* takeEvents({ Applied: PlanningRunEvent.Applied });
        expect(event?.payload).toMatchObject({ warehouseId: warehouse.id, counts: { make: 1 } });

        // They are planned anew, so nothing changes, and nobody is told to look at them.
        expect(yield* plan({ eq: { variantId: table } })).toEqual([
          "01-14 make 10 table for 01-15",
        ]);
        expect(yield* applied()).toEqual(once);

        yield* need(warehouse, { variantId: table }, "SO-1", "4", {
          requestedOn: day("1970-01-20"),
        });
        yield* need(warehouse, { variantId: table }, "SO-2", "1", {
          requestedOn: day("1970-01-27"),
        });
        const [first, second, ...others] = yield* applied();
        expect(first).toBe(once[0]?.replace("10 01-14 to 01-15", "4 01-20 to 01-20"));
        expect(second).toMatch(/ planned 1 01-27 to 01-27$/u);
        expect(others).toEqual([]);

        yield* Reservations.Reservations.use((reservations) =>
          reservations.release({ companyId, demand: "sales-order", documentId: "SO-2" }),
        );
        expect(yield* applied()).toEqual([first, second?.replace("planned", "cancelled")]);
      }).pipe(inCompany),
    );

    it.effect("leaves a work order that somebody changed, and plans around it", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const planning = yield* Planning.Planning;
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table } = yield* newWorkshop();
        yield* need(warehouse, { variantId: table }, "SO-1", "10", {
          requestedOn: day("1970-01-15"),
        });
        const run = planning.run({ warehouseId: warehouse.id });
        const planned = Effect.map(
          orders.find({ eq: { variantId: table, status: "planned" } }),
          ({ items }) => Array.map(items, ({ quantity: amount }) => amountOf(amount)).toSorted(),
        );
        const first = yield* run;
        yield* planning.apply(first.id);
        const [made] = (yield* orders.find({ eq: { variantId: table } })).items;
        const { id } = yield* Effect.orDie(Effect.fromOption(Option.fromUndefinedOr(made)));

        const second = yield* run;
        expect(yield* refusalOf(planning.apply(first.id))).toBe("manufacturing.superseded");
        yield* TestClock.adjust("1 minute");
        yield* orders.update(id, { quantity: quantity("6") });
        // It does not know of the six.
        expect(yield* refusalOf(planning.apply(second.id))).toBe("manufacturing.superseded");
        expect(yield* planned).toEqual(["6"]);

        const { id: third } = yield* run;
        yield* planning.apply(third);
        expect(yield* planned).toEqual(["4", "6"]);
        // Once more, as when it was cut short and is begun again.
        yield* planning.apply(third);
        expect(yield* planned).toEqual(["4", "6"]);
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

    it.effect("plans what is forecast, but for what customers ordered of it", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const forecasts = yield* Forecasts.Forecasts;
        const { warehouse, top, plan } = yield* newWorkshop();
        const melbourne = yield* newWarehouse("MEL");
        const period = {
          variantId: top.variantId,
          from: day("1970-01-20"),
          until: day("1970-01-31"),
        };
        const january = yield* forecasts.create({
          ...period,
          warehouseId: warehouse.id,
          quantity: quantity("20"),
        });
        yield* forecasts.create({
          ...period,
          warehouseId: melbourne.id,
          quantity: quantity("99"),
        });
        // Of this one, one left and the rest was given up.
        yield* receive(warehouse, top, "1");
        yield* need(warehouse, top, "SO-1", "3", { requestedOn: day("1970-01-20") });
        const shipments = yield* Shipments.Shipments;
        const { id } = yield* shipments.create({
          warehouseId: warehouse.id,
          documentIds: ["SO-1"],
        });
        yield* shipments.pick(id);
        yield* shipments.pack(id);
        yield* shipments.ship(id);
        yield* Reservations.Reservations.use((reservations) =>
          Effect.flatMap(Tenancy.currentCompany, (companyId) =>
            reservations.release({ companyId, demand: "sales-order", documentId: "SO-1" }),
          ),
        );
        // One for the period, one for no day, which was made before it, and one elsewhere.
        yield* need(warehouse, top, "SO-2", "4", { requestedOn: day("1970-01-31") });
        yield* need(warehouse, top, "SO-3", "1");
        yield* need(melbourne, top, "SO-4", "5", { requestedOn: day("1970-01-31") });
        expect(yield* plan()).toEqual([
          "01-01 buy 1 top for 01-01 late",
          "01-15 buy 15 top for 01-20",
          "01-26 buy 4 top for 01-31",
        ]);

        yield* forecasts.archive(january.id);
        expect(yield* plan()).toEqual([
          "01-01 buy 1 top for 01-01 late",
          "01-26 buy 4 top for 01-31",
        ]);
      }).pipe(inCompany),
    );

    it.effect("counts an order without a day for the day that it was made", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const forecasts = yield* Forecasts.Forecasts;
        const { warehouse, top, plan } = yield* newWorkshop();
        yield* need(warehouse, top, "SO-1", "5");
        yield* forecasts.create({
          warehouseId: warehouse.id,
          variantId: top.variantId,
          from: day("1970-01-01"),
          until: day("1970-01-31"),
          quantity: quantity("5"),
        });
        expect(yield* plan()).toEqual(["01-01 buy 5 top for 01-01 late"]);
      }).pipe(inCompany),
    );

    it.effect("keeps a forecast in the product's own unit, and refuses one of nothing", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const forecasts = yield* Forecasts.Forecasts;
        const { warehouse, top } = yield* newWorkshop();
        const mugs = yield* newProduct("Mug", {
          packs: [{ unit: unit("XBX"), factor: decimal("12") }],
        });
        const varnish = yield* newProduct("Varnish", { kind: "consumable" });
        const input = {
          warehouseId: warehouse.id,
          variantId: mugs.variantId,
          from: day("1970-02-01"),
          until: day("1970-02-28"),
          quantity: quantity("2", "XBX"),
        };
        yield* takeEvents(ForecastEvent);
        const made = yield* forecasts.create(input).pipe(asLee);
        expect([made.productId, amountOf(made.quantity), made.quantity.unit]).toEqual([
          mugs.id,
          "24",
          "EA",
        ]);
        const changed = yield* forecasts.update(made.id, { until: day("1970-02-14") });
        expect([amountOf(changed.quantity), changed.from, changed.until]).toEqual([
          "24",
          "1970-02-01",
          "1970-02-14",
        ]);
        expect(
          Array.map(yield* takeEvents(ForecastEvent), ({ type, payload }) => [type, payload]),
        ).toMatchObject([
          [
            ForecastEvent.Created.type,
            { forecastId: made.id, quantity: { amount: "24", unit: "EA" }, until: "1970-02-28" },
          ],
          [ForecastEvent.Updated.type, { forecastId: made.id, until: "1970-02-14" }],
        ]);

        yield* forecasts.create({ ...input, variantId: top.variantId, quantity: quantity("1") });
        const found = (query: Forecast.ForecastQuery) =>
          Effect.map(forecasts.find(query), ({ items }) => Array.map(items, ({ id }) => id));
        expect(yield* found({ eq: { variantId: mugs.variantId } })).toEqual([made.id]);
        expect(yield* found({ range: { until: { lte: day("1970-02-14") } } })).toEqual([made.id]);

        expect([
          yield* refusalOf(forecasts.update(made.id, { until: day("1970-01-31") })),
          yield* refusalOf(forecasts.create({ ...input, variantId: varnish.variantId })),
          yield* refusalOf(forecasts.create(input).pipe(inCompany)),
        ]).toEqual(["manufacturing.days", "manufacturing.not-stocked", "manufacturing.warehouse"]);
      }).pipe(inCompany),
    );

    it.effect("makes and buys in the lots of the warehouse, one size for each variant", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const sizes = yield* LotSizes.LotSizes;
        const { warehouse, table, leg, plan } = yield* newWorkshop();
        const melbourne = yield* newWarehouse("MEL");
        const varnish = yield* newProduct("Varnish", { kind: "consumable" });
        const ofTables = {
          warehouseId: warehouse.id,
          variantId: table,
          policy: LotSize.Fixed.make({ quantity: decimal("4") }),
        };
        yield* takeEvents(LotSizeEvent);
        const made = yield* sizes.create(ofTables).pipe(asLee);
        expect(made.unit).toBe("EA");
        expect(
          Array.map(yield* takeEvents(LotSizeEvent), ({ type, payload }) => [type, payload]),
        ).toEqual([[LotSizeEvent.Created.type, LotSizeEvent.payloadOf(made)]]);
        yield* sizes.create({
          warehouseId: warehouse.id,
          variantId: leg.variantId,
          policy: LotSize.MinMultiple.make({ minimum: decimal("0"), multiple: decimal("50") }),
        });
        yield* sizes.create({
          ...ofTables,
          warehouseId: melbourne.id,
          policy: LotSize.Fixed.make({ quantity: decimal("1") }),
        });
        yield* need(warehouse, { variantId: table }, "SO-1", "6", {
          requestedOn: day("1970-01-15"),
        });
        expect(yield* plan({ in: { kind: ["make"] } })).toEqual([
          "01-15 make 4 table for 01-15",
          "01-15 make 4 table for 01-15",
        ]);
        expect(yield* plan({ eq: { variantId: leg.variantId } })).toEqual([
          "01-12 buy 50 leg for 01-15",
        ]);

        expect([
          yield* refusalOf(sizes.create(ofTables)),
          yield* refusalOf(sizes.create({ ...ofTables, variantId: varnish.variantId })),
          yield* refusalOf(sizes.create(ofTables).pipe(inCompany)),
        ]).toEqual(["AlreadyExists", "manufacturing.not-stocked", "manufacturing.warehouse"]);

        yield* sizes.update(made.id, { policy: LotSize.Fixed.make({ quantity: decimal("6") }) });
        expect(yield* plan({ in: { kind: ["make"] } })).toEqual(["01-14 make 6 table for 01-15"]);
        yield* sizes.archive(made.id);
        expect(yield* refusalOf(sizes.create(ofTables))).toBe("AlreadyExists");
      }).pipe(inCompany),
    );
  });

  layer(servicesOn(database, [lee, ...leePlans]), { buildPerTest: true })(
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
