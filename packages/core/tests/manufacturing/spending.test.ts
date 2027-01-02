/** Unit: what the work of an order costs, and what closing it expenses. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as ValuationEntry from "../../src/inventory/ValuationEntry.ts";
import type * as Doing from "../../src/manufacturing/internal/doing.ts";
import * as Spending from "../../src/manufacturing/internal/spending.ts";
import * as WorkOrder from "../../src/manufacturing/WorkOrder.ts";
import * as WorkOrderCost from "../../src/manufacturing/WorkOrderCost.ts";
import type * as Money from "../../src/Money.ts";
import { AUD, decimal, money, quantity } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const rates = { labour: money("50"), machine: money("0"), overhead: money("10") };

const shown = ({ amount }: Money.Money) => BigDecimal.format(amount);

const showing = Array.map(({ element, amount }: WorkOrderCost.Line) => [
  Option.getOrElse(element, () => "all"),
  Option.match(amount, { onNone: () => "?", onSome: shown }),
]);

const recordOf = (kind: WorkOrderCost.Kind, lines: ReadonlyArray<WorkOrderCost.Line>) =>
  Effect.map(
    sampleOf(WorkOrderCost.WorkOrderCost),
    (sample) => new WorkOrderCost.WorkOrderCost({ ...fieldsOf(sample), kind, lines }),
  );

const minutes = (amount: string, operation = "CUT") => ({ operation, minutes: decimal(amount) });

describe("what the work of an order costs", () => {
  it.effect("is its time at each rate, to eight decimals, and nothing at no rate", () =>
    Effect.sync(() => {
      expect(showing(Spending.worked([], { rates }, minutes("50"), decimal("0")))).toEqual([
        ["labour", "41.66666667"],
        ["overhead", "8.33333333"],
      ]);
    }),
  );

  it.effect("gives back what was recorded of it, whatever an hour costs by then", () =>
    Effect.gen(function* () {
      const record = yield* recordOf("spent", [
        ...Spending.worked([], { rates }, minutes("50"), decimal("0")),
        ...Spending.worked([], { rates }, minutes("600", "GLUE"), decimal("0")),
      ]);
      const dearer = { rates: { ...rates, labour: money("500") } };
      const back = (amount: string) =>
        showing(Spending.worked([record], dearer, minutes(amount), decimal("50")));
      expect(back("-50")).toEqual([
        ["labour", "-41.66666667"],
        ["overhead", "-8.33333333"],
      ]);
      expect(back("-10")).toEqual([
        ["labour", "-8.33333333"],
        ["overhead", "-1.66666667"],
      ]);
    }),
  );

  it.effect("says which components nothing says the cost of, and none that inventory values", () =>
    Effect.gen(function* () {
      const sample = yield* sampleOf(WorkOrder.Component);
      const order = yield* sampleOf(WorkOrder.WorkOrder);
      const wanted = (isStocked: boolean): Doing.Wanted => ({
        component: { ...sample, isStocked },
        quantity: quantity("3"),
        lotId: Option.none(),
        locationId: Option.none(),
      });
      const both = [wanted(true), wanted(false)];
      const unknown = Spending.used(both, HashMap.empty());
      expect([
        showing(Spending.used(both, HashMap.make([sample.variantId, money("2.5")]))),
        showing(unknown),
      ]).toEqual([[["material", "7.5"]], [["material", "?"]]]);

      const report = Spending.reportOf(order, [yield* recordOf("spent", unknown)], [], AUD);
      expect([report.uncosted, report.planned, Spending.expensed(report)]).toEqual([
        [sample.id],
        Option.none(),
        [],
      ]);
    }),
  );

  it.effect(
    "counts what was paid beside what stock is worth, and not what it turns out later",
    () =>
      Effect.gen(function* () {
        const order = yield* sampleOf(WorkOrder.WorkOrder);
        const sample = fieldsOf(yield* sampleOf(ValuationEntry.ValuationEntry));
        const entry = (
          kind: ValuationEntry.Kind,
          moveKind: "production-consume" | "production-output",
          total: string,
          variance = "0",
        ) =>
          new ValuationEntry.ValuationEntry({
            ...sample,
            kind,
            moveKind: Option.some(moveKind),
            total: money(total),
            variance: money(variance),
          });
        const report = Spending.reportOf(
          order,
          [],
          [
            entry("out", "production-consume", "-30"),
            entry("true-up", "production-consume", "-5"),
            // A standard cost of 20 for what was planned at 24.
            entry("in", "production-output", "20", "4"),
          ],
          AUD,
        );
        expect([
          shown(report.spent),
          shown(report.made),
          showing(Spending.expensed(report)),
        ]).toEqual(["30", "24", [["all", "6"]]]);
      }),
  );
});
