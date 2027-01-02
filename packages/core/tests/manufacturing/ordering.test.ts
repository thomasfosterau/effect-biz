/** Unit: what a work order is released with, and what it asks of inventory. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as Product from "../../src/catalogue/Product.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as BillOfMaterials from "../../src/manufacturing/BillOfMaterials.ts";
import type * as Explosion from "../../src/manufacturing/Explosion.ts";
import type * as LeadTime from "../../src/manufacturing/LeadTime.ts";
import * as Ordering from "../../src/manufacturing/internal/ordering.ts";
import * as Routing from "../../src/manufacturing/Routing.ts";
import * as WorkCentre from "../../src/manufacturing/WorkCentre.ts";
import * as WorkOrder from "../../src/manufacturing/WorkOrder.ts";
import { day, decimal, money, percent, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (kind: number, last: number) =>
  `0190a6e4-1c2d-7abc-8def-${String(kind).padStart(2, "0")}${String(last).padStart(10, "0")}`;

const variant = (last: number) => Product.VariantId.make(idOf(1, last));
const component = (last: number) => BillOfMaterials.ComponentId.make(idOf(2, last));
const line = (last: number) => WorkOrder.LineId.make(idOf(3, last));

const table = variant(0);
const on = day("2026-07-01");

/** A table of a cover (1) that is never kept, made of cloth (2), with varnish (3) that nobody counts. */
const worked = Effect.fnUntraced(function* (change: Partial<Explosion.Explosion> = {}) {
  const product = yield* sampleOf(Product.Product);
  const { id: productId } = product;
  const bill = new BillOfMaterials.BillOfMaterials({
    ...fieldsOf(yield* sampleOf(BillOfMaterials.BillOfMaterials)),
    status: "active",
    variantId: table,
    components: Array.map([1, 3], (each) => ({
      id: component(each),
      variantId: variant(each),
      quantity: quantity("1"),
      scrap: percent("0"),
      isOptional: false,
      alternates: [],
      operation: each === 1 ? Option.some("SEW") : Option.none(),
    })),
  });
  const routing = new Routing.Routing({
    ...fieldsOf(yield* sampleOf(Routing.Routing)),
    operations: [],
  });
  const leadTime: LeadTime.LeadTime = {
    variantId: table,
    routingId: routing.id,
    startsOn: on,
    endsOn: day("2026-07-08"),
    minutes: decimal("60"),
    operations: [
      {
        operation: "SEW",
        workCentreId: WorkCentre.WorkCentreId.make(idOf(4, 1)),
        startsOn: day("2026-07-03"),
        endsOn: day("2026-07-06"),
        minutes: decimal("60"),
      },
    ],
  };
  const taken = (path: readonly [number, ...Array<number>], isPhantom = false): Explosion.Line => ({
    path: Array.map(path, component),
    variantId: variant(Array.lastNonEmpty(path)),
    productId,
    quantity: quantity("5"),
    billOfMaterialsId: Option.none(),
    isPhantom,
  });
  const leftOver = (last: number, amount: string): Explosion.LeftOver => ({
    path: [],
    variantId: variant(last),
    productId,
    quantity: quantity(amount),
  });
  const input: Ordering.Worked = {
    bill,
    explosion: {
      variantId: table,
      billOfMaterialsId: bill.id,
      on,
      quantity: quantity("5"),
      lines: [taken([1], true), taken([1, 2]), taken([3])],
      byProducts: [leftOver(4, "0"), leftOver(5, "2")],
      ...change,
    },
    routing: Option.some(routing),
    leadTime: Option.some(leadTime),
    products: HashMap.fromIterable(
      Array.map(Array.range(0, 5), (each) => [
        variant(each),
        new Product.Product({
          ...fieldsOf(product),
          kind: each === 3 ? "consumable" : "stocked",
        }),
      ]),
    ),
  };

  return { input, taken };
});

describe("the plan of an order", () => {
  it.effect("goes through what is never kept, and asks inventory for what it keeps", () =>
    Effect.gen(function* () {
      const { input } = yield* worked();
      const { components, byProducts, ...rest } = yield* Effect.fromResult(Ordering.planned(input));
      const plan: WorkOrder.Plan = {
        ...rest,
        components: Array.map(components, (each, index) => ({ ...each, id: line(index) })),
        byProducts: Array.map(byProducts, (each, index) => ({ ...each, id: line(10 + index) })),
      };
      // The cloth is for the operation of the cover that it goes into.
      expect(
        Array.map(components, ({ componentId, operation }) => [componentId, operation]),
      ).toEqual([
        [component(2), Option.some("SEW")],
        [component(3), Option.none()],
      ]);

      const order = new WorkOrder.WorkOrder({
        ...fieldsOf(yield* sampleOf(WorkOrder.WorkOrder)),
        variantId: table,
        quantity: quantity("5"),
        startsOn: on,
        dueOn: day("2026-07-02"),
      });
      // Cloth is wanted by the day that it is sewn.
      expect(
        Array.map(Ordering.demandOf(order, plan).lines, ({ lineId, requestedOn }) => [
          lineId,
          requestedOn,
        ]),
      ).toEqual([[line(0), "2026-07-03"]]);
      // All of it comes when the work can be done, which is later than it is due.
      expect(
        Array.map(
          Ordering.supplyOf(order, plan, HashMap.make([table, money("82")])).lines,
          ({ lineId, quantity: made, expectedOn, unitCost }) => [
            lineId,
            show(made),
            expectedOn,
            unitCost,
          ],
        ),
      ).toEqual([
        [order.id, "5 EA", "2026-07-08", money("82")],
        [line(10), "2 EA", "2026-07-08", undefined],
      ]);
    }),
  );

  it.effect("is refused when it takes more than inventory reserves at once", () =>
    Effect.gen(function* () {
      const { taken } = yield* worked();
      const { input } = yield* worked({ lines: Array.makeBy(501, () => taken([2])) });
      expect(Result.mapError(Ordering.planned(input), ({ _tag }) => _tag)).toEqual(
        Result.fail("BusinessRuleViolation"),
      );
    }),
  );

  it.effect("without a routing, is done the day that it starts", () =>
    Effect.gen(function* () {
      const { input } = yield* worked();
      const { routingId, endsOn, operations } = yield* Effect.fromResult(
        Ordering.planned({ ...input, routing: Option.none(), leadTime: Option.none() }),
      );
      expect({ routingId, endsOn, operations }).toEqual({
        routingId: Option.none(),
        endsOn: on,
        operations: [],
      });
    }),
  );
});

describe("what may be ordered", () => {
  const ruleOf = <A>(result: Result.Result<A, { readonly code: string }>) =>
    Option.map(Result.getFailure(result), ({ code }) => code);

  it("is due no sooner than it starts", () => {
    expect(ruleOf(Ordering.checkDays({ startsOn: on, dueOn: on }))).toEqual(Option.none());
    expect(ruleOf(Ordering.checkDays({ startsOn: on, dueOn: day("2026-06-30") }))).toEqual(
      Option.some("manufacturing.days"),
    );
  });

  it.effect("is made by a revision that was activated and not archived", () =>
    Effect.gen(function* () {
      const { bill } = (yield* worked()).input;
      const but = (change: Partial<BillOfMaterials.BillOfMaterials>) =>
        ruleOf(
          Ordering.checkRevision(
            new BillOfMaterials.BillOfMaterials({ ...fieldsOf(bill), ...change }),
          ),
        );
      const auditOf = (archivedAt: Audit.AuditFields["archivedAt"]) =>
        new Audit.AuditFields({ ...fieldsOf(bill.audit), archivedAt });
      const audit = auditOf(Option.none());
      const refused = Option.some("manufacturing.revision");

      expect(but({ audit })).toEqual(Option.none());
      // One that was superseded may still be named, to make more of the same.
      expect(but({ audit, status: "obsolete" })).toEqual(Option.none());
      expect(but({ audit, status: "draft" })).toEqual(refused);
      expect(but({ audit: auditOf(Option.some(bill.audit.createdAt)) })).toEqual(refused);
    }),
  );

  it.effect("is kept in stock itself", () =>
    Effect.gen(function* () {
      const { bill } = (yield* worked()).input;
      const phantom = (isPhantom: boolean) =>
        ruleOf(
          Ordering.checkOrdered(
            new BillOfMaterials.BillOfMaterials({ ...fieldsOf(bill), isPhantom }),
          ),
        );
      expect(phantom(false)).toEqual(Option.none());
      expect(phantom(true)).toEqual(Option.some("manufacturing.phantom"));
    }),
  );
});

describe("what an order makes is to cost", () => {
  it.effect("by its bill's batch, with what a by-product bears shared over all of it", () =>
    Effect.gen(function* () {
      const { productId } = yield* sampleOf(WorkOrder.ByProduct);
      const bearing = (last: number, cost: string) => ({
        variantId: variant(last),
        productId,
        quantity: quantity("1"),
        cost: money(cost),
      });
      const leftOver = (last: number, amount: string) => ({
        variantId: variant(last),
        quantity: quantity(amount),
      });
      // Thirty by a bill for ten: three times what its two lines of offcuts bear, over nine.
      const costs = Ordering.unitCostsOf(
        { variantId: table, quantity: quantity("30") },
        [leftOver(4, "4"), leftOver(4, "5"), leftOver(5, "1")],
        quantity("10"),
        { unitCost: money("82"), byProducts: [bearing(4, "2"), bearing(4, "1")] },
      );
      expect(Array.map([0, 4, 5], (each) => HashMap.get(costs, variant(each)))).toEqual([
        Option.some(money("82")),
        Option.some(money("1")),
        // The roll-up says nothing of it.
        Option.none(),
      ]);
    }),
  );
});

describe("the life of an order", () => {
  it.effect("is told by an event of each step, with what the order then says", () =>
    Effect.gen(function* () {
      const order = yield* sampleOf(WorkOrder.WorkOrder);
      const plan = yield* sampleOf(WorkOrder.Plan);
      const mark = yield* sampleOf(StockRecord.Mark);
      const planned = Ordering.created(Ordering.revised(order, { status: "planned" }));
      const moved = Ordering.updated(planned.next, { dueOn: day("2026-08-01") });
      const released = Ordering.released(moved.next, plan, mark);
      const cancelled = Ordering.cancelled(released.next, mark);
      expect(
        Array.map([planned, moved, released, cancelled], ({ next, events }) => [
          next.status,
          ...Array.map(
            events,
            (event) => event({ kind: WorkOrder.ENTITY, id: next.id, version: 1 }).type,
          ),
        ]),
      ).toEqual([
        ["planned", "manufacturing.work-order.created"],
        ["planned", "manufacturing.work-order.updated"],
        ["released", "manufacturing.work-order.released"],
        ["cancelled", "manufacturing.work-order.cancelled"],
      ]);
      expect([cancelled.next.dueOn, cancelled.next.released, cancelled.next.cancelled]).toEqual([
        "2026-08-01",
        Option.some(mark),
        Option.some(mark),
      ]);
    }),
  );
});
