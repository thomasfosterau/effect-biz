import { layer } from "@effect/vitest";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import type * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrderEvent from "@thomasfosterau/effect-biz/manufacturing/WorkOrderEvent";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import { percent } from "../../../core/tests/catalogue/fixtures.ts";
import { asLee } from "../../../core/tests/sales/fixtures.ts";
import type { On } from "../databases.ts";
import {
  amountOf,
  configure,
  day,
  decimal,
  first,
  levelsOf,
  newProduct,
  newWarehouse,
  promisesOf,
  quantity,
  receive,
  refusalOf,
  show,
  some,
  takeEvents,
} from "../inventory/fixtures.ts";
import { newCentre, newMade } from "./fixtures.ts";
import { inCompany, lee, servicesOn } from "./orderFixtures.ts";

const same = Schema.toEquivalence(WorkOrder.WorkOrder);

/** Puts a bill for one of a variant into effect. */
const billFor = Effect.fnUntraced(function* (
  variantId: Product.VariantId,
  components: BillOfMaterials.Components,
  input: Partial<BillOfMaterials.CreateInput> = {},
) {
  const bills = yield* BillsOfMaterials.BillsOfMaterials;
  const { id } = yield* bills.create({
    variantId,
    quantity: quantity("1"),
    components,
    ...input,
  });
  return yield* bills.activate(id, { from: day("1970-01-01") });
});

/** Puts a routing for ten of a variant into effect. */
const routingFor = Effect.fnUntraced(function* (
  variantId: Product.VariantId,
  operations: Routing.Operations,
) {
  const routings = yield* Routings.Routings;
  const { id } = yield* routings.create({ variantId, quantity: quantity("10"), operations });
  return yield* routings.activate(id, { from: day("1970-01-01") });
});

/** What the company waits for of a variant: how much, by when, and whether it still does. */
const expectedOf = Effect.fnUntraced(function* (variantId: Product.VariantId) {
  const arrivals = yield* Arrivals.Arrivals;
  const { items } = yield* arrivals.find({ eq: { variantId } });

  return Array.map(
    items,
    (each) =>
      `${amountOf({ amount: IncomingStock.openOf(each) })} on ${Option.getOrElse(each.expectedOn, () => "no day")}`,
  );
});

/**
 * A table of a top, four legs, a bag of fixings that is never kept, which is
 * two screws and a washer, and varnish that nobody counts; sawdust comes of it.
 */
const newTable = Effect.fnUntraced(function* () {
  yield* configure();
  const warehouse = yield* newWarehouse("SYD");
  const table = yield* newMade("Table");
  const fixings = yield* newMade("Fixings");
  const top = yield* newProduct("Top");
  const leg = yield* newProduct("Leg");
  const screw = yield* newProduct("Screw");
  const varnish = yield* newProduct("Varnish", { kind: "consumable" });
  const sawdust = yield* newProduct("Sawdust");
  const chair = yield* newProduct("Chair");
  const saw = yield* newCentre("SAW");
  const bench = yield* newCentre("BENCH");
  yield* billFor(
    fixings,
    [{ variantId: screw.variantId, quantity: quantity("2"), scrap: percent("10") }],
    { isPhantom: true },
  );
  const bill = yield* billFor(
    table,
    [
      { variantId: top.variantId, quantity: quantity("1"), operation: "CUT" },
      { variantId: leg.variantId, quantity: quantity("4"), operation: "ASSEMBLE" },
      { variantId: fixings, quantity: quantity("1"), operation: "ASSEMBLE" },
      { variantId: varnish.variantId, quantity: quantity("1") },
    ],
    {
      byProducts: [
        { variantId: sawdust.variantId, quantity: quantity("2"), costShare: percent("0") },
      ],
    },
  );
  const routing = yield* routingFor(table, [
    { code: "CUT", workCentreId: saw, runMinutes: decimal("480"), instructions: "Mind the grain" },
    {
      code: "ASSEMBLE",
      workCentreId: bench,
      setupMinutes: decimal("60"),
      runMinutes: decimal("420"),
    },
  ]);

  return { warehouse, table, fixings, top, leg, screw, varnish, sawdust, chair, bill, routing };
});

/** Every rule of stored work orders, on one database. */
export const workOrdersSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(servicesOn(database), { buildPerTest: true })(`work orders, ${name}`, (it) => {
    it.effect("plans an order, and works out the day that it was not given", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table, chair } = yield* newTable();
        const plain = yield* newMade("Plain");
        const wanted = { variantId: table, warehouseId: warehouse.id, quantity: quantity("10") };

        // 1970-01-01 is a Thursday, and the two operations take a day each.
        const today = yield* orders.create(wanted);
        const due = yield* orders.create({ ...wanted, dueOn: day("1970-01-13") });
        const both = yield* orders.create({
          ...wanted,
          startsOn: day("1970-01-05"),
          dueOn: day("1970-02-27"),
        });
        // Nothing says what work this takes, so it is done the day it starts.
        const unrouted = yield* orders.create({
          ...wanted,
          variantId: plain,
          quantity: quantity("1", "DZN"),
          dueOn: day("1970-03-01"),
        });
        expect(
          Array.map(
            [today, due, both, unrouted],
            ({ startsOn, dueOn, quantity: made, status }) =>
              `${startsOn} ${dueOn} ${show(made)} ${status}`,
          ),
        ).toEqual([
          "1970-01-01 1970-01-02 10 EA planned",
          "1970-01-12 1970-01-13 10 EA planned",
          "1970-01-05 1970-02-27 10 EA planned",
          "1970-03-01 1970-03-01 12 EA planned",
        ]);
        expect([today.number, due.number]).toEqual(["WO-0001", "WO-0002"]);
        expect(same(yield* orders.get(both.id), both)).toBe(true);

        const elsewhere = yield* newWarehouse("MEL").pipe(inCompany);
        const closed = yield* newWarehouse("OLD");
        yield* Warehouses.Warehouses.use((warehouses) => warehouses.archive(closed.id));
        expect([
          yield* refusalOf(orders.create({ ...wanted, variantId: chair.variantId })),
          yield* refusalOf(orders.create({ ...wanted, warehouseId: elsewhere.id })),
          yield* refusalOf(orders.create({ ...wanted, warehouseId: closed.id })),
          yield* refusalOf(
            orders.create({ ...wanted, startsOn: day("1970-01-05"), dueOn: day("1970-01-02") }),
          ),
        ]).toEqual([
          "manufacturing.not-manufacturable",
          "manufacturing.warehouse",
          "manufacturing.warehouse",
          "manufacturing.days",
        ]);
        // A refused order takes no number.
        const last = yield* orders.create(wanted);
        expect(last.number).toBe("WO-0005");
      }).pipe(inCompany),
    );

    it.effect(
      "changes an order while it is planned, and finds orders by what they are for",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const orders = yield* WorkOrders.WorkOrders;
          const { warehouse, table, chair, bill, routing } = yield* newTable();
          const plain = yield* newMade("Plain");
          const draft = yield* orders.create({
            variantId: table,
            warehouseId: warehouse.id,
            quantity: quantity("10"),
            startsOn: day("1970-01-05"),
            origin: { kind: "sales-order", id: "SO-7", lineId: "1" },
            note: "For the fair",
          });
          const more = yield* orders.update(
            draft.id,
            { quantity: quantity("20"), billOfMaterialsId: Option.some(bill.id) },
            1,
          );
          // More is made in the same days, until a day is given.
          expect([more.startsOn, more.dueOn, show(more.quantity)]).toEqual([
            "1970-01-05",
            "1970-01-06",
            "20 EA",
          ]);
          const moved = yield* orders.update(draft.id, {
            startsOn: day("1970-01-07"),
            note: Option.none(),
            routingId: Option.some(routing.id),
          });
          expect([moved.startsOn, moved.dueOn, moved.note]).toEqual([
            "1970-01-07",
            "1970-01-12",
            Option.none(),
          ]);
          expect([
            yield* refusalOf(orders.update(draft.id, { quantity: quantity("1") }, 1)),
            yield* refusalOf(
              orders.update(draft.id, { dueOn: day("1970-01-01"), startsOn: day("1970-01-02") }),
            ),
            yield* refusalOf(
              orders.update(draft.id, {
                choices: [{ componentId: first(bill.components).id, variantId: chair.variantId }],
              }),
            ),
            // A bill and a routing of something else.
            yield* refusalOf(
              orders.create({
                variantId: plain,
                warehouseId: warehouse.id,
                quantity: quantity("1"),
                billOfMaterialsId: bill.id,
              }),
            ),
            yield* refusalOf(
              orders.create({
                variantId: plain,
                warehouseId: warehouse.id,
                quantity: quantity("1"),
                routingId: routing.id,
              }),
            ),
          ]).toEqual([
            "ConcurrencyConflict",
            "manufacturing.days",
            "manufacturing.choice",
            "NotFound",
            "NotFound",
          ]);

          const other = yield* orders.create({
            variantId: plain,
            warehouseId: warehouse.id,
            quantity: quantity("1"),
            startsOn: day("1970-02-01"),
          });
          const idsOf = Effect.map(
            ({ items }: { readonly items: ReadonlyArray<WorkOrder.WorkOrder> }) =>
              Array.map(items, ({ id }) => id),
          );
          const { companyId } = draft;
          expect([
            yield* idsOf(orders.find({ originIds: ["SO-7"] })),
            yield* idsOf(orders.find({ eq: { companyId, variantId: plain } })),
            yield* idsOf(orders.find({ range: { dueOn: { lte: day("1970-01-31") } } })),
            yield* idsOf(orders.find({ sort: [{ field: "startsOn", direction: "desc" }] })),
          ]).toEqual([[draft.id], [other.id], [draft.id], [other.id, draft.id]]);

          yield* orders.cancel(draft.id, "The fair is off");
          expect([
            yield* refusalOf(orders.update(draft.id, { quantity: quantity("1") })),
            yield* refusalOf(orders.release(draft.id)),
            yield* refusalOf(orders.cancel(draft.id)),
          ]).toEqual(["InvalidTransition", "InvalidTransition", "InvalidTransition"]);
          const recorded = yield* takeEvents(WorkOrderEvent);
          expect(
            Array.map(recorded, ({ type }) => type.replace("manufacturing.work-order.", "")),
          ).toEqual(["created", "created", "updated", "updated", "cancelled"]);
          expect(
            yield* Effect.orDie(
              Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(recorded),
            ),
          ).not.toContain("fair");
        }).pipe(inCompany),
    );

    it.effect("releases an order with what its bill and routing say then, and reserves it", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const made = yield* newTable();
        const { warehouse, table, top, leg, screw, varnish, sawdust } = made;
        yield* receive(warehouse, leg, "50");
        yield* receive(warehouse, top, "6");
        const planned = yield* orders.create({
          variantId: table,
          warehouseId: warehouse.id,
          quantity: quantity("10"),
          startsOn: day("1970-01-05"),
        });
        // Lee runs orders, and may not so much as look at the stock.
        const order = yield* orders.release(planned.id, 1).pipe(asLee);
        expect(same(yield* orders.get(order.id), order)).toBe(true);
        const plan = some(order.plan);
        const named = HashMap.make(
          [top.variantId, "top"],
          [leg.variantId, "leg"],
          [screw.variantId, "screw"],
          [varnish.variantId, "varnish"],
        );
        expect(
          Array.map(
            plan.components,
            ({ variantId, quantity: taken, operation, isStocked }) =>
              `${Option.getOrElse(HashMap.get(named, variantId), () => "something else")} ${show(taken)} ${Option.getOrElse(operation, () => "-")} ${isStocked}`,
          ),
        ).toEqual([
          "top 10 EA CUT true",
          "leg 40 EA ASSEMBLE true",
          "screw 22 EA ASSEMBLE true",
          "varnish 10 EA - false",
        ]);
        expect([plan.billOfMaterialsId, plan.routingId, plan.on, plan.endsOn]).toEqual([
          made.bill.id,
          Option.some(made.routing.id),
          "1970-01-05",
          "1970-01-06",
        ]);
        expect(
          Array.map(
            plan.operations,
            ({ code, startsOn, endsOn, instructions }) =>
              `${code} ${startsOn} ${endsOn} ${Option.getOrElse(instructions, () => "-")}`,
          ),
        ).toEqual(["CUT 1970-01-05 1970-01-05 Mind the grain", "ASSEMBLE 1970-01-06 1970-01-06 -"]);

        expect([
          yield* promisesOf(leg),
          yield* promisesOf(top),
          yield* promisesOf(screw),
          yield* promisesOf(varnish),
          yield* levelsOf(leg),
        ]).toEqual([
          [`${order.id} 40+0`],
          [`${order.id} 6+4`],
          [`${order.id} 0+22`],
          [],
          ["50 (40)"],
        ]);
        const reservations = yield* Reservations.Reservations;
        const wanted = yield* reservations.find({ eq: { documentId: order.id } });
        expect(
          Array.sort(
            Array.map(wanted.items, ({ requestedOn }) => some(requestedOn)),
            O.String,
          ),
        ).toEqual(["1970-01-05", "1970-01-06", "1970-01-06"]);
        expect([yield* expectedOf(table), yield* expectedOf(sawdust.variantId)]).toEqual([
          ["10 on 1970-01-06"],
          ["20 on 1970-01-06"],
        ]);

        // What is in effect later changes nothing of it.
        const next = yield* bills.revise(made.bill.id);
        yield* bills.update(next.id, {
          components: [{ variantId: leg.variantId, quantity: quantity("3") }],
        });
        yield* bills.activate(next.id, { from: day("1970-01-01") });
        expect(same(yield* orders.get(order.id), order)).toBe(true);
        expect(yield* refusalOf(orders.update(order.id, { quantity: quantity("1") }))).toBe(
          "InvalidTransition",
        );

        const cancelled = yield* orders.cancel(order.id, "Nobody wants one").pipe(asLee);
        expect(some(cancelled.cancelled).reason).toEqual(Option.some("Nobody wants one"));
        expect([yield* promisesOf(leg), yield* levelsOf(leg), yield* expectedOf(table)]).toEqual([
          [`${order.id} 0+40 released`],
          ["50 (0)"],
          ["0 on 1970-01-06"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("releases nothing that it can't say how to make, or that is never kept", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const bills = yield* BillsOfMaterials.BillsOfMaterials;
        const { warehouse, table, fixings, leg } = yield* newTable();
        const plain = yield* newMade("Plain");
        const draft = yield* bills.create({
          variantId: table,
          quantity: quantity("1"),
          components: [{ variantId: leg.variantId, quantity: quantity("1") }],
        });
        const planned = (input: Pick<WorkOrder.CreateInput, "variantId" | "billOfMaterialsId">) =>
          Effect.map(
            orders.create({ warehouseId: warehouse.id, quantity: quantity("1"), ...input }),
            ({ id }) => id,
          );
        expect([
          yield* refusalOf(orders.release(yield* planned({ variantId: plain }))),
          yield* refusalOf(orders.release(yield* planned({ variantId: fixings }))),
          yield* refusalOf(
            orders.release(yield* planned({ variantId: table, billOfMaterialsId: draft.id })),
          ),
        ]).toEqual(["manufacturing.no-bill", "manufacturing.phantom", "manufacturing.revision"]);
      }).pipe(inCompany),
    );
  });

  layer(servicesOn(database, [lee]), { buildPerTest: true })(
    `work orders that inventory is not open to, ${name}`,
    (it) => {
      it.effect("are not planned", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const orders = yield* WorkOrders.WorkOrders;
          const { warehouse, table } = yield* newTable();
          expect(
            yield* refusalOf(
              orders.create({
                variantId: table,
                warehouseId: warehouse.id,
                quantity: quantity("1"),
              }),
            ),
          ).toBe("Unavailable");
        }).pipe(inCompany),
      );
    },
  );
};
