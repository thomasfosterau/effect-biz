/** Unit: what is made and bought of what a plan says. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as Product from "../../src/catalogue/Product.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Applying from "../../src/manufacturing/internal/applying.ts";
import * as PlanningRun from "../../src/manufacturing/PlanningRun.ts";
import * as WorkOrder from "../../src/manufacturing/WorkOrder.ts";
import { day, decimal, quantity } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const PLANNER = "the planner";

const idOf = (kind: number, last: number) =>
  `0190a6e4-1c2d-7abc-8def-0${kind}${`${last}`.padStart(10, "0")}`;

const table = Product.VariantId.make(idOf(1, 1));
const chair = Product.VariantId.make(idOf(1, 2));
const nameOf = (id: Product.VariantId) => (id === table ? "table" : "chair");

const auditAt = (minute: number, updatedBy: string) =>
  Effect.map(sampleOf(Audit.AuditFields), (audit) => {
    const at = DateTime.makeUnsafe(minute * 60_000);
    return new Audit.AuditFields({
      ...fieldsOf(audit),
      createdAt: at,
      updatedAt: at,
      updatedBy,
      archivedAt: Option.none(),
    });
  });

/** An order that planning made in the first minute, unless the changes say otherwise. */
const orderOf = Effect.fnUntraced(function* (
  index: number,
  changes: Partial<WorkOrder.WorkOrder> = {},
) {
  return new WorkOrder.WorkOrder({
    ...fieldsOf(yield* sampleOf(WorkOrder.WorkOrder)),
    id: WorkOrder.WorkOrderId.make(idOf(2, index)),
    variantId: table,
    quantity: quantity("5"),
    startsOn: day("2026-07-06"),
    dueOn: day("2026-07-10"),
    status: "planned",
    origin: Option.some({ kind: "planning", id: idOf(4, 1), lineId: "1" }),
    released: Option.none(),
    audit: yield* auditAt(1, PLANNER),
    ...changes,
  });
});

const lineOf = Effect.fnUntraced(function* (
  index: number,
  variantId: Product.VariantId,
  amount: string,
  actBy: string,
  changes: Partial<PlanningRun.PlanLine> = {},
) {
  return new PlanningRun.PlanLine({
    ...fieldsOf(yield* sampleOf(PlanningRun.PlanLine)),
    id: PlanningRun.PlanLineId.make(idOf(3, index)),
    kind: "make",
    variantId,
    quantity: quantity(amount),
    actBy: day(actBy),
    dueOn: Option.some(day(actBy)),
    neededOn: Option.some(day(actBy)),
    ...changes,
  });
});

const show = ({ startsOn, dueOn, quantity: { amount } }: Applying.Settings) =>
  `${BigDecimal.format(amount)} from ${startsOn.slice(5)} to ${dueOn.slice(5)}`;

describe("the orders of a plan", () => {
  it.effect("become what the plan says, with as few changes as can be", () =>
    Effect.gen(function* () {
      const late = yield* orderOf(1, { dueOn: day("2026-07-20") });
      const early = yield* orderOf(2);
      const unneeded = yield* orderOf(3, { variantId: chair });
      const lines = [
        yield* lineOf(1, table, "9", "2026-07-24"),
        yield* lineOf(2, table, "5", "2026-07-06", { dueOn: Option.some(day("2026-07-10")) }),
        yield* lineOf(3, table, "5.0", "2026-07-15"),
        yield* lineOf(4, chair, "1", "2026-07-01", { kind: "buy" }),
      ];
      const { create, update, cancel } = Applying.reconcile(lines, [late, early, unneeded]);
      expect(
        Array.map(create, ({ line, settings }) => [nameOf(line.variantId), show(settings)]),
      ).toEqual([["table", "9 from 07-24 to 07-24"]]);
      expect(Array.map(update, ({ order, settings }) => [order.id, show(settings)])).toEqual([
        [late.id, "5 from 07-15 to 07-15"],
      ]);
      expect(Array.map(cancel, ({ id }) => id)).toEqual([unneeded.id]);
    }),
  );

  it.effect("are planning's own until somebody else changes or releases them", () =>
    Effect.gen(function* () {
      const orders = [
        yield* orderOf(1),
        yield* orderOf(2, { audit: yield* auditAt(1, "ana") }),
        yield* orderOf(3, { status: "released" }),
        yield* orderOf(4, { origin: Option.none() }),
        yield* orderOf(5, {
          origin: Option.some({ kind: "sales-order", id: "SO-1", lineId: "1" }),
        }),
      ];
      expect(Array.map(orders, Applying.isFirm(PLANNER))).toEqual([false, true, true, true, true]);
    }),
  );
});

describe("a run", () => {
  it.effect("is what the warehouse needs until something that it did not know is settled", () =>
    Effect.gen(function* () {
      const sample = fieldsOf(yield* sampleOf(PlanningRun.PlanningRun));
      const audit = yield* auditAt(5, PLANNER);
      const runOf = (index: number) =>
        new PlanningRun.PlanningRun({
          ...sample,
          id: PlanningRun.PlanningRunId.make(idOf(4, index)),
          audit,
        });
      const [earlier, run, later] = [runOf(1), runOf(2), runOf(3)];
      const lastly = yield* auditAt(6, "ana");
      const mark = { by: "ana", reason: Option.none() };
      const isLatest = (
        runs: ReadonlyArray<PlanningRun.PlanningRun>,
        orders: ReadonlyArray<WorkOrder.WorkOrder> = [],
      ) => Result.isSuccess(Applying.checkLatest(run, runs, orders, PLANNER));
      const own = yield* orderOf(1, { audit: yield* auditAt(6, PLANNER) });
      const changed = yield* orderOf(2, { audit: lastly });
      // Work was done for it since, which the stock tells of.
      const worked = yield* orderOf(3, {
        status: "in-progress",
        released: Option.some({ ...mark, at: DateTime.makeUnsafe(60_000) }),
        audit: lastly,
      });
      const released = yield* orderOf(4, {
        status: "released",
        released: Option.some({ ...mark, at: DateTime.makeUnsafe(360_000) }),
      });
      expect([
        isLatest([earlier, run], [own, worked]),
        isLatest([earlier, run, later]),
        isLatest([run], [changed]),
        isLatest([run], [released]),
      ]).toEqual([true, false, false, false]);
    }),
  );
});

describe("the purchases of a plan", () => {
  it.effect("are what has to be ordered next, less what is being bought", () =>
    Effect.gen(function* () {
      const buy = (index: number, what: Product.VariantId, amount: string, on: string) =>
        lineOf(index, what, amount, on, {
          kind: "buy",
          neededOn: Option.some(day("2026-08-01")),
        });
      const lines = [
        yield* buy(1, table, "7", "2026-07-20"),
        yield* buy(2, table, "3", "2026-07-06"),
        yield* buy(3, table, "4", "2026-07-06"),
        yield* buy(4, chair, "2", "2026-07-08"),
        yield* lineOf(5, chair, "9", "2026-07-01"),
      ];
      const next = (...covered: ReadonlyArray<readonly [Product.VariantId, string]>) =>
        Array.map(
          Applying.nextPurchases(
            lines,
            HashMap.fromIterable(Array.map(covered, ([id, amount]) => [id, decimal(amount)])),
          ),
          ({ variantId, quantity: { amount } }) =>
            `${BigDecimal.format(amount)} ${nameOf(variantId)}`,
        );
      expect(next()).toEqual(["7 table", "2 chair"]);
      expect(next([table, "5"], [chair, "2"])).toEqual(["2 table"]);
      expect(next([table, "8"])).toEqual(["6 table", "2 chair"]);
      expect(next([table, "99"], [chair, "99"])).toEqual([]);
    }),
  );
});
