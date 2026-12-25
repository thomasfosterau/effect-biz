import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Costing from "../../src/inventory/internal/costing.ts";
import * as StockCost from "../../src/inventory/StockCost.ts";
import * as StockMove from "../../src/inventory/StockMove.ts";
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

  const worth = (state: Costing.State) => BigDecimal.format(StockCost.valueOf(state));
  const violationOf = <A>(outcome: Result.Result<A, BizError.BusinessRuleViolation>) =>
    Effect.map(Effect.flip(Effect.fromResult(outcome)), ({ code }) => code);

  it.effect("says so when nothing tells what something is worth", () =>
    Effect.gen(function* () {
      const arrival = {
        moveId: Option.none(),
        receivedAt,
        quantity: amount("1"),
        unitCost: Option.none(),
      };
      const priced = { ...arrival, unitCost: Option.some(amount("4")) };
      const none = Costing.nothing("fifo");
      const codes = yield* Effect.all(
        [
          violationOf(Costing.receive(none, arrival, round)),
          violationOf(Costing.issue(none, amount("1"), round)),
          violationOf(Costing.receive(Costing.nothing("standard"), priced, round)),
          violationOf(Costing.revalue(none, "standard", round)),
        ],
        { concurrency: 1 },
      );
      expect(codes).toEqual([
        "inventory.cost-unknown",
        "inventory.cost-unknown",
        "inventory.standard-cost-unset",
        "inventory.standard-cost-unset",
      ]);
      const { state } = yield* Effect.fromResult(Costing.receive(none, priced, round));
      const again = yield* Effect.fromResult(Costing.receive(state, arrival, round));
      expect(worth(again.state)).toBe("8");
    }),
  );

  it.effect("is worth another amount only when a standard cost says so", () =>
    Effect.gen(function* () {
      const { state } = yield* run(Costing.nothing("fifo"), ["+10@4", "+10@6"]);
      const averaged = yield* Effect.fromResult(Costing.revalue(state, "average", round));
      expect([averaged.state.layers.length, worth(averaged.state)]).toEqual([1, "100"]);
      const same = yield* Effect.fromResult(Costing.revalue(state, "fifo", round));
      expect(same).toEqual({ state, change: amount("0") });

      const set = Costing.setStandard(state, amount("7"), round);
      expect([worth(set.state), BigDecimal.format(set.change)]).toEqual(["100", "0"]);
      const standard = yield* Effect.fromResult(Costing.revalue(set.state, "standard", round));
      expect([worth(standard.state), BigDecimal.format(standard.change)]).toEqual(["140", "40"]);
      const lower = Costing.setStandard(standard.state, amount("6.5"), round);
      expect([worth(lower.state), BigDecimal.format(lower.change)]).toEqual(["130", "-10"]);
    }),
  );

  it.effect("puts a landed cost on what is left of the goods it was for", () =>
    Effect.gen(function* () {
      const moveOf = (last: number) =>
        Option.some(StockMove.MoveId.make(`0190a6e4-1c2d-7abc-8def-0000000000f${last}`));
      const quantity = amount("10");
      const arriving = (moveId: ReturnType<typeof moveOf>) => ({
        moveId,
        receivedAt,
        quantity,
        unitCost: Option.some(amount("4")),
      });
      const first = yield* Effect.fromResult(
        Costing.receive(Costing.nothing("fifo"), arriving(moveOf(1)), round),
      );
      const second = yield* Effect.fromResult(
        Costing.receive(first.state, arriving(moveOf(2)), round),
      );
      const { state } = yield* Effect.fromResult(Costing.issue(second.state, amount("5"), round));
      const land = (from: Costing.State, moveId: ReturnType<typeof moveOf>) => {
        const done = Costing.land(from, { moveId, quantity }, amount("20"), round);
        return [worth(done.state), BigDecimal.format(done.value), BigDecimal.format(done.variance)];
      };
      expect(land(state, moveOf(1))).toEqual(["70", "10", "10"]);
      expect(land(state, moveOf(2))).toEqual(["80", "20", "0"]);
      expect(land(state, moveOf(3))).toEqual(["60", "0", "20"]);
      expect(land(state, Option.none())).toEqual(["60", "0", "20"]);
      const averaged = yield* Effect.fromResult(Costing.revalue(state, "average", round));
      expect(land(averaged.state, moveOf(3))).toEqual(["80", "20", "0"]);
      const standard = Costing.setStandard(state, amount("4"), round);
      const revalued = yield* Effect.fromResult(Costing.revalue(standard.state, "standard", round));
      expect(land(revalued.state, moveOf(2))).toEqual(["60", "0", "20"]);
    }),
  );
});
