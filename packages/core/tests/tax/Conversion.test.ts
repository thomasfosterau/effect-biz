/** Unit: what a document comes to in the company's own currency, over many documents and rates. */
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { counterexample } from "../../../../tests/properties.ts";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as Money from "../../src/Money.ts";
import * as Rate from "../../src/Rate.ts";
import * as Rounding from "../../src/Rounding.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import { AUD, day, decimal, money, percent, show } from "../catalogue/fixtures.ts";
import { codeOf } from "./fixtures.ts";

const USD = Currency.make("USD");

const rateOf = (value: string, to = AUD) =>
  new ExchangeRate.ExchangeRate({
    from: USD,
    to,
    rate: new Rate.Rate({ value: decimal(value) }),
    on: day("2026-06-30"),
    source: "test",
  });

/** Documents with refunds and free lines among them, in a currency of two places. */
const documents = Arbitrary.schema(
  Schema.Struct({
    lines: Schema.Array(
      Schema.Struct({
        minor: Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 })),
        code: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
      }),
    ).check(Schema.isMaxLength(8)),
    isTaxInclusive: Schema.Boolean,
    mode: Rounding.RoundingMode,
    rate: Schema.Literals(["0.0067", "0.655", "1", "1.5", "149.37"]),
    to: Schema.Literals(["AUD", "JPY", "KWD"]),
  }),
);

const percentages = ["0", "5.5", "10", "33.333"];

const converted = ({ lines, isTaxInclusive, mode, rate, to }: Arbitrary.Type<typeof documents>) =>
  Result.flatMap(
    Calculation.calculate(
      Array.map(lines, ({ minor, code }, index) => ({
        id: String(index),
        amount: Money.fromMinorUnits(BigInt(minor), USD),
        code: codeOf(code),
        percentage: percent(percentages[code] ?? "0"),
      })),
      { currency: USD, isTaxInclusive, basis: "line", mode },
    ),
    (calculation) => Conversion.convert(calculation, rateOf(rate, Currency.make(to)), mode),
  );

const totalOf = (amounts: ReadonlyArray<Money.Money>) =>
  BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount));

const isWhole = ({ amount, currency }: Money.Money) =>
  BigDecimal.equals(amount, BigDecimal.scale(amount, Currency.minorUnits(currency)));

describe("a document in the company's own currency", () => {
  it.effect("adds up, whatever is on it", () =>
    Effect.gen(function* () {
      expect(
        yield* counterexample(documents, (document) =>
          Effect.map(
            Effect.fromResult(converted(document)),
            ({ lines, codes, net, tax, gross }) => {
              const nets = Array.map(lines, (line) => line.net);
              const taxes = Array.map(codes, (code) => code.tax);
              return (
                lines.length === document.lines.length &&
                Array.every([...nets, ...taxes, gross], isWhole) &&
                BigDecimal.equals(totalOf(taxes), tax.amount) &&
                BigDecimal.equals(totalOf([net, tax]), gross.amount) &&
                (Array.isReadonlyArrayEmpty(lines) || BigDecimal.equals(totalOf(nets), net.amount))
              );
            },
          ),
        ),
      ).toEqual(Option.none());
    }),
  );

  it.effect("shares the cents that rounding leaves between the lines, by size", () =>
    Effect.gen(function* () {
      const line = (id: string, amount: string) => ({
        id,
        amount: money(amount, USD),
        code: codeOf(1),
        percentage: percent("10"),
      });
      const calculation = yield* Effect.fromResult(
        Calculation.calculate([line("a", "0.1"), line("b", "0.3"), line("c", "0.1")], {
          currency: USD,
          isTaxInclusive: false,
          basis: "document",
          mode: "half-from-zero",
        }),
      );
      const { lines, net, tax, gross } = yield* Effect.fromResult(
        Conversion.convert(calculation, rateOf("1.55"), "half-from-zero"),
      );
      // 0.155, 0.465 and 0.155 round to 0.16, 0.47 and 0.16, two cents over the net.
      expect(Array.map(lines, (each) => show(each.net))).toEqual([
        "0.15 AUD",
        "0.46 AUD",
        "0.16 AUD",
      ]);
      expect(Array.map([net, tax, gross], show)).toEqual(["0.77 AUD", "0.08 AUD", "0.85 AUD"]);
    }),
  );
});
