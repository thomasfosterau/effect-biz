import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Costing from "../../src/inventory/internal/costing.ts";
import * as StockCost from "../../src/inventory/StockCost.ts";
import type * as Settings from "../../src/inventory/Settings.ts";
import { between, counterexample } from "../../../../tests/properties.ts";
import { decimal as amount } from "../catalogue/fixtures.ts";

const cents = new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 });
const round: Costing.Round = (value) => Rounding.round(value, cents);
const receivedAt = DateTime.makeUnsafe("1970-01-01T00:00:00Z");

/** `+10@4` takes ten in at four; `-3` lets three go. */
const step = (text: string) => {
  const [quantity = "0", cost] = text.slice(1).split("@");
  return {
    isIn: text.startsWith("+"),
    quantity: amount(quantity),
    unitCost: Option.map(Option.fromUndefinedOr(cost), amount),
  };
};

const run = Effect.fnUntraced(function* (state: Costing.State, steps: ReadonlyArray<string>) {
  return yield* Effect.reduce(
    Array.map(steps, step),
    () => ({ state, value: amount("0"), out: Array.empty<string>(), variance: amount("0") }),
    Effect.fnUntraced(function* (so, { isIn, quantity, unitCost }) {
      if (isIn) {
        const done = yield* Effect.fromResult(
          Costing.receive(
            so.state,
            { moveId: Option.none(), receivedAt, quantity, unitCost },
            round,
          ),
        );
        return {
          ...so,
          state: done.state,
          value: BigDecimal.sumAll([so.value, done.value, done.trueUp]),
          variance: BigDecimal.sum(so.variance, done.variance),
        };
      }
      const done = yield* Effect.fromResult(Costing.issue(so.state, quantity, round));

      return {
        ...so,
        state: done.state,
        value: BigDecimal.subtract(so.value, done.value),
        out: [...so.out, BigDecimal.format(done.value)],
      };
    }),
  );
});

interface Row {
  readonly method: Settings.Method;
  readonly steps: ReadonlyArray<string>;
  /** What each issue took. */
  readonly out: ReadonlyArray<string>;
  /** What is left, and what it is worth. */
  readonly left: readonly [string, string];
  /** What was paid beyond what stock is worth. */
  readonly variance?: string;
}

const table: ReadonlyArray<Row> = [
  { method: "fifo", steps: ["+10@4", "+10@6", "-12"], out: ["52"], left: ["8", "48"] },
  { method: "average", steps: ["+10@4", "+10@6", "-12"], out: ["60"], left: ["8", "40"] },
  {
    method: "standard",
    steps: ["+10@4", "+10@6", "-12"],
    out: ["60"],
    left: ["8", "40"],
  },
  { method: "standard", steps: ["+10@5.5"], out: [], left: ["10", "50"], variance: "5" },
  // The last of a layer takes what rounding left in it.
  {
    method: "fifo",
    steps: ["+3@3.333333333", "-1", "-1", "-1"],
    out: ["3.33", "3.34", "3.33"],
    left: ["0", "0"],
  },
  // What left before it came is put right when it comes.
  { method: "fifo", steps: ["+1@4", "-3", "+5@6"], out: ["12"], left: ["3", "18"] },
  { method: "average", steps: ["+1@4", "-3", "+5@6"], out: ["12"], left: ["3", "18"] },
];

const startOf = (method: Settings.Method): Costing.State => ({
  ...Costing.nothing(method),
  standard: method === "standard" ? Option.some(amount("5")) : Option.none(),
});

describe("costing", () => {
  it.effect.each(table)("$method: $steps", ({ method, steps, out, left, variance = "0" }) =>
    Effect.gen(function* () {
      const done = yield* run(startOf(method), steps);
      expect(done.out).toEqual(out);
      expect([
        BigDecimal.format(StockCost.quantityOf(done.state)),
        BigDecimal.format(StockCost.valueOf(done.state)),
      ]).toEqual(left);
      expect(BigDecimal.format(done.variance)).toBe(variance);
    }),
  );

  const steps = Arbitrary.array(
    Arbitrary.all({
      isIn: Arbitrary.schema(Schema.Boolean),
      quantity: between(1, 50),
      cents: between(0, 999),
    }),
    { maxLength: 20 },
  );
  it.effect.each(["fifo", "average", "standard"] as const)(
    "under %s the entries always add up to what is left",
    (method) =>
      Effect.gen(function* () {
        const failure = yield* counterexample(steps, (after) =>
          Effect.map(
            run(startOf(method), [
              "+1@1",
              ...Array.map(after, ({ isIn, quantity, cents: cost }) =>
                isIn ? `+${quantity}@${cost / 100}` : `-${quantity}`,
              ),
            ]),
            ({ state, value }) => BigDecimal.equals(StockCost.valueOf(state), value),
          ),
        );
        expect(failure).toEqual(Option.none());
      }),
  );
});
