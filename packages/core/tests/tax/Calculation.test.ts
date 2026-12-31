/** Unit: the arithmetic of tax, over many documents. */
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { describe, expect } from "vite-plus/test";
import { counterexample } from "../../../../tests/properties.ts";
import * as Currency from "../../src/Currency.ts";
import * as Money from "../../src/Money.ts";
import * as Rounding from "../../src/Rounding.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Settings from "../../src/tax/Settings.ts";
import { AUD, money, percent, show } from "../catalogue/fixtures.ts";
import { codeOf } from "./fixtures.ts";

/** The rates of the codes that documents are made of: some that never divide evenly. */
const rates = ["0", "5.5", "7", "10", "17.5", "33.333", "250"];

const lineOf = (id: string, amount: Money.Money, code: number): Calculation.Line => ({
  id,
  amount,
  code: codeOf(code),
  percentage: percent(rates[code] ?? "0"),
});

/** Documents with refunds among their lines, and codes that several lines share. */
const Document = Schema.Struct({
  amounts: Schema.Array(
    Schema.Struct({
      minor: Schema.Int.check(Schema.isBetween({ minimum: -100_000, maximum: 100_000 })),
      code: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: rates.length - 1 })),
    }),
  ).check(Schema.isMaxLength(12)),
  basis: Settings.Basis,
  mode: Rounding.RoundingMode,
  currency: Schema.Literals(["AUD", "JPY", "KWD"]),
});

const documents = Arbitrary.schema(Document);

/** The document's prices before tax, and the same document with its prices after. */
const bothWays = ({ amounts, basis, mode, currency: code }: typeof Document.Type) =>
  Result.gen(function* () {
    const currency = Currency.make(code);
    const terms = { currency, basis, mode };
    const lines = Array.map(amounts, ({ minor, code: rate }, index) =>
      lineOf(String(index), Money.fromMinorUnits(BigInt(minor), currency), rate),
    );
    const exclusive = yield* Calculation.calculate(lines, { ...terms, isTaxInclusive: false });
    const inclusive = yield* Calculation.calculate(
      Array.zipWith(lines, exclusive.lines, (line, { gross }) => ({ ...line, amount: gross })),
      { ...terms, isTaxInclusive: true },
    );

    return { exclusive, inclusive };
  });

const same = Schema.toEquivalence(Calculation.Calculation);

const totalOf = (amounts: ReadonlyArray<Money.Money>) =>
  BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount));

const taxesOf = ({ lines, tax }: Calculation.Calculation) => ({
  lines: Array.map(lines, (line) => show(line.tax)),
  tax: show(tax),
});

describe("the tax on a document", () => {
  it.effect("is the same whether its prices include it or not, by line and by document", () =>
    Effect.gen(function* () {
      expect(
        yield* counterexample(documents, (document) =>
          Effect.map(Effect.fromResult(bothWays(document)), ({ exclusive, inclusive }) =>
            same(exclusive, inclusive),
          ),
        ),
      ).toEqual(Option.none());
    }),
  );

  it.effect("adds up, by line and by code", () =>
    Effect.gen(function* () {
      expect(
        yield* counterexample(documents, (document) =>
          Effect.map(Effect.fromResult(bothWays(document)), ({ inclusive }) =>
            Array.every(["net", "tax", "gross"] as const, (part) => {
              const total = inclusive[part].amount;
              return (
                BigDecimal.equals(totalOf(Array.map(inclusive.lines, Struct.get(part))), total) &&
                BigDecimal.equals(totalOf(Array.map(inclusive.codes, Struct.get(part))), total)
              );
            }),
          ),
        ),
      ).toEqual(Option.none());
    }),
  );

  it.effect("is rounded once for each code by document, and for each line by line", () =>
    Effect.gen(function* () {
      const lines = [
        lineOf("a", money("0.55"), 3),
        lineOf("b", money("0.55"), 3),
        lineOf("c", money("0.55"), 1),
        lineOf("d", money("0.55"), 3),
      ];
      const by = (basis: Settings.Basis) =>
        Effect.map(
          Effect.fromResult(
            Calculation.calculate(lines, {
              currency: AUD,
              isTaxInclusive: false,
              basis,
              mode: "half-from-zero",
            }),
          ),
          taxesOf,
        );
      expect(yield* by("line")).toEqual({
        lines: ["0.06 AUD", "0.06 AUD", "0.03 AUD", "0.06 AUD"],
        tax: "0.21 AUD",
      });
      // 10% of 1.65 is 0.17 rounded.
      expect(yield* by("document")).toEqual({
        lines: ["0.06 AUD", "0.05 AUD", "0.03 AUD", "0.06 AUD"],
        tax: "0.2 AUD",
      });
    }),
  );

  it.effect.each([
    ["core.money-scale", money("0.555")],
    ["core.currency-mismatch", money("1", Currency.make("USD"))],
  ] as const)("refuses an amount that is not of the document: %s", ([code, amount]) =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        Effect.fromResult(
          Calculation.calculate([lineOf("a", amount, 3)], {
            currency: AUD,
            isTaxInclusive: true,
            basis: "line",
            mode: "half-even",
          }),
        ),
      );
      expect(refused.code).toBe(code);
    }),
  );
});
