/** Unit: what the work of an order takes and where from, and what is recorded of it. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Unit from "../../src/catalogue/Unit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import type { Decided } from "../../src/internal/service.ts";
import * as IncomingStock from "../../src/inventory/IncomingStock.ts";
import * as Location from "../../src/inventory/Location.ts";
import * as Lot from "../../src/inventory/Lot.ts";
import * as Reservation from "../../src/inventory/Reservation.ts";
import * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as Doing from "../../src/manufacturing/internal/doing.ts";
import * as WorkOrder from "../../src/manufacturing/WorkOrder.ts";
import { decimal, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (kind: number, last: number) =>
  `0190a6e4-1c2d-7abc-8def-${String(kind).padStart(2, "0")}${String(last).padStart(10, "0")}`;

const lineId = WorkOrder.LineId.make(idOf(1, 1));
const shelf = Location.LocationId.make(idOf(2, 1));
const yard = Location.LocationId.make(idOf(2, 2));
const lot = (last: number) => Lot.LotId.make(idOf(3, last));
const promise = Reservation.ReservationId.make(idOf(4, 1));

/** An order of ten that takes twelve of one thing, of which a promise has this much set aside. */
const ordered = Effect.fnUntraced(function* (
  allocations: ReadonlyArray<Reservation.Allocation>,
  change: Partial<Reservation.Reservation> = {},
) {
  const sample = fieldsOf(yield* sampleOf(WorkOrder.WorkOrder));
  const plan = yield* sampleOf(WorkOrder.Plan);
  const component: WorkOrder.Component = {
    ...(yield* sampleOf(WorkOrder.Component)),
    id: lineId,
    quantity: quantity("12"),
    isStocked: true,
  };
  const order = new WorkOrder.WorkOrder({
    ...sample,
    quantity: quantity("10"),
    status: "released",
    progress: Option.none(),
  });
  const reservation = new Reservation.Reservation({
    ...fieldsOf(yield* sampleOf(Reservation.Reservation)),
    id: promise,
    lineId,
    quantity: decimal("12"),
    fulfilled: decimal("0"),
    status: "active",
    allocations,
    ...change,
  });
  const wanted = (
    amount: string,
    where: Partial<Pick<Doing.Wanted, "lotId" | "locationId">> = {},
  ): Doing.Wanted => ({
    component,
    quantity: quantity(amount),
    lotId: Option.none(),
    locationId: Option.none(),
    ...where,
  });

  return {
    order,
    plan: { ...plan, components: [component] },
    wanted,
    /** What is taken, from where, and whether it was promised. */
    taken: (...lines: ReadonlyArray<Doing.Wanted>) =>
      Result.mapBoth(Doing.takingMoves(order, [reservation], lines), {
        onFailure: ({ code }) => code,
        onSuccess: Array.map(({ from, lotId, quantity: moved, reservationId }) => [
          show(moved),
          StockRecord.isLocation(from) && from.locationId === shelf ? "shelf" : "yard",
          lotId === undefined ? "-" : lotId.slice(-1),
          reservationId === promise,
        ]),
      }),
  };
});

const aside = (
  locationId: Location.LocationId,
  lotId: Option.Option<Lot.LotId>,
  amount: string,
): Reservation.Allocation => ({ locationId, lotId, quantity: decimal(amount) });

describe("what an order takes", () => {
  it.effect("is what is set aside for it, each line from what the ones before have left", () =>
    Effect.gen(function* () {
      const { taken, wanted } = yield* ordered([
        aside(shelf, Option.some(lot(1)), "5"),
        aside(yard, Option.some(lot(2)), "4"),
      ]);
      expect(taken(wanted("3"), wanted("4"))).toEqual(
        Result.succeed([
          ["3 EA", "shelf", "1", true],
          ["2 EA", "shelf", "1", true],
          ["2 EA", "yard", "2", true],
        ]),
      );
      expect(taken(wanted("2", { lotId: Option.some(lot(2)) }))).toEqual(
        Result.succeed([["2 EA", "yard", "2", true]]),
      );
      expect(taken(wanted("10"))).toEqual(Result.fail("manufacturing.not-set-aside"));
      expect(taken(wanted("5", { lotId: Option.some(lot(2)) }))).toEqual(
        Result.fail("manufacturing.not-set-aside"),
      );
    }),
  );

  it.effect("is counted against its promise as far as that goes, and taken without it beyond", () =>
    Effect.gen(function* () {
      const { taken, wanted } = yield* ordered([aside(shelf, Option.none(), "5")]);
      const there = { locationId: Option.some(yard) };
      expect(taken(wanted("5"), wanted("9", there), wanted("1", there))).toEqual(
        Result.succeed([
          ["5 EA", "shelf", "-", true],
          ["7 EA", "yard", "-", true],
          ["2 EA", "yard", "-", false],
          ["1 EA", "yard", "-", false],
        ]),
      );
    }),
  );

  it.effect("is promised no more once the order is completed", () =>
    Effect.gen(function* () {
      const { taken, wanted } = yield* ordered([], { status: "released" });
      expect(taken(wanted("1", { locationId: Option.some(yard) }))).toEqual(
        Result.succeed([["1 EA", "yard", "-", false]]),
      );
    }),
  );

  it.effect("is its share of what was made, rounded up, and never more than the plan", () =>
    Effect.gen(function* () {
      const { order, plan, wanted } = yield* ordered([]);
      const units: Unit.Units = HashMap.make([
        quantity("1").unit,
        { ...(yield* sampleOf(Unit.Definition)), decimals: 0 },
      ]);
      const usedBy = (from: WorkOrder.WorkOrder, amount: string) =>
        Result.map(
          Doing.usedBy(units, from, plan, decimal(amount)),
          Array.map((each) => show(each.quantity)),
        );
      // Three of ten are 3.6 of twelve.
      expect(usedBy(order, "3")).toEqual(Result.succeed(["4 EA"]));
      const { next } = Doing.consumed(order, [wanted("3")], Option.none());
      expect([usedBy(next, "3"), usedBy(next, "2"), usedBy(next, "25")]).toEqual([
        Result.succeed(["1 EA"]),
        Result.succeed([]),
        Result.succeed(["9 EA"]),
      ]);
    }),
  );
});

/** What an order says was done for it, in short. */
const doneFor = (order: WorkOrder.WorkOrder) => {
  const { components, operations, made, scrapped, byProducts } = Doing.progressOf(order);
  const shown = Array.map(({ quantity: done }: WorkOrder.Done) => show(done));
  return {
    status: order.status,
    components: shown(components),
    operations: Array.map(operations, (each) => [each.code, BigDecimal.format(each.minutes)]),
    made: show(made),
    scrapped: show(scrapped),
    byProducts: shown(byProducts),
  };
};

const typesOf = ({ next, events }: Decided<WorkOrder.WorkOrder>) =>
  Array.map(events, (event) =>
    event({ kind: WorkOrder.ENTITY, id: next.id, version: 1 }).type.replace(
      "manufacturing.work-order.",
      "",
    ),
  );

const ruleOf = <A>(result: Result.Result<A, { readonly code: string }>) =>
  Option.map(Result.getFailure(result), ({ code }) => code);

describe("what was done for an order", () => {
  it.effect("adds up over its commands, and the first of them starts it", () =>
    Effect.gen(function* () {
      const { order, plan: sample, wanted } = yield* ordered([]);
      const operation = { ...(yield* sampleOf(WorkOrder.Operation)), code: "CUT" };
      const plan = { ...sample, operations: [operation] };
      const report = (from: WorkOrder.WorkOrder, minutes: string, code = "CUT") =>
        Doing.reported(from, plan, { operation: code, minutes: decimal(minutes) });

      const taken = Doing.consumed(order, [wanted("2"), wanted("3")], Option.none());
      expect([taken.next.status, typesOf(taken)]).toEqual(["in-progress", ["consumed"]]);
      const timed = yield* Effect.fromResult(
        Result.flatMap(report(taken.next, "30"), ({ next }) => report(next, "-10")),
      );
      expect([
        ruleOf(report(timed.next, "-20.5")),
        ruleOf(report(timed.next, "1", "GLUE")),
      ]).toEqual([
        Option.some("manufacturing.minutes"),
        Option.some("manufacturing.unknown-operation"),
      ]);

      const leftOver = {
        lineId: WorkOrder.LineId.make(idOf(1, 2)),
        variantId: order.variantId,
        quantity: quantity("1"),
      };
      const make = (from: WorkOrder.WorkOrder, good: string, more: Partial<Doing.Made> = {}) =>
        Doing.produced(
          from,
          {
            good: decimal(good),
            scrapped: decimal("0"),
            byProducts: [leftOver],
            wanted: [],
            ...more,
          },
          Option.none(),
        );
      const some = make(timed.next, "4");
      const rest = make(some.next, "5", { scrapped: decimal("1"), wanted: [wanted("7")] });
      expect([typesOf(some), typesOf(rest)]).toEqual([["produced"], ["consumed", "produced"]]);

      const { next: completed } = Doing.completed(rest.next, yield* sampleOf(StockRecord.Mark));
      const done = {
        status: "completed",
        components: ["12 EA"],
        operations: [["CUT", "20"]],
        made: "9 EA",
        scrapped: "1 EA",
        byProducts: ["2 EA"],
      };
      expect(doneFor(completed)).toEqual(done);
      // What was forgotten is added, and does not start it again.
      expect(doneFor((yield* Effect.fromResult(report(completed, "5"))).next)).toEqual({
        ...done,
        operations: [["CUT", "25"]],
      });
    }),
  );

  it.effect("is what its plan has, and at least something", () =>
    Effect.gen(function* () {
      const { order, plan, wanted } = yield* ordered([]);
      expect(
        Result.map(
          Doing.restOf(order, plan),
          Array.map((each) => show(each.quantity)),
        ),
      ).toEqual(Result.succeed(["12 EA"]));
      const { next } = Doing.consumed(order, [wanted("12")], Option.none());
      expect([
        ruleOf(Doing.restOf(next, plan)),
        ruleOf(Doing.lineIn(plan.components, WorkOrder.LineId.make(idOf(1, 9)))),
        ruleOf(Doing.checkMade({ takesComponents: true })),
        ruleOf(Doing.checkMade({ scrapped: quantity("1") })),
      ]).toEqual([
        Option.some("manufacturing.nothing-to-take"),
        Option.some("manufacturing.unknown-line"),
        Option.some("manufacturing.nothing-made"),
        Option.none(),
      ]);
    }),
  );

  it.effect("goes into stock as what was expected, where it is usually kept or a line says", () =>
    Effect.gen(function* () {
      const { order } = yield* ordered([]);
      const incoming = IncomingStock.IncomingId.make(idOf(5, 1));
      const made = { variantId: order.variantId, quantity: quantity("1") };
      const moves = Doing.makingMoves(order, [{ id: incoming, lineId: order.id }], shelf, [
        { ...made, lineId: order.id },
        { ...made, lineId, locationId: yard },
      ]);
      expect(
        Array.map(moves, ({ to, incomingId }) => [
          StockRecord.isLocation(to) && to.locationId,
          incomingId,
        ]),
      ).toEqual([
        [shelf, incoming],
        [yard, undefined],
      ]);
      // Made for a line of a sales order, it is that line's first. What else comes of it is nobody's.
      const firstFor = (origin: WorkOrder.Origin) =>
        Array.map(
          Doing.makingMoves(
            new WorkOrder.WorkOrder({ ...fieldsOf(order), origin: Option.some(origin) }),
            [],
            shelf,
            [
              { ...made, lineId: order.id },
              { ...made, lineId },
            ],
          ),
          (each) => each.bringsFor,
        );
      expect([
        firstFor({ kind: "sales-order", id: "SO-1", lineId: "2" }),
        firstFor({ kind: "sales-order", id: "SO-1" }),
        firstFor({ kind: "planning", id: "RUN-1" }),
      ]).toEqual([
        [{ demand: "sales-order", documentId: "SO-1", lineId: "2" }, undefined],
        [{ demand: "sales-order", documentId: "SO-1" }, undefined],
        [undefined, undefined],
      ]);
      const many = (count: number) =>
        ruleOf(
          Doing.checkMoves(
            Array.flatMap(
              Array.makeBy(count, () => moves),
              (each) => each,
            ),
          ),
        );
      expect([many(250), many(251)]).toEqual([
        Option.none(),
        Option.some("manufacturing.too-many-lines"),
      ]);
    }),
  );
});
