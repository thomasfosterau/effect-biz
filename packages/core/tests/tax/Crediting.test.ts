/** Unit: what crediting a document takes off it, over many documents and credits of them. */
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
import type * as BizError from "../../src/BizError.ts";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as Money from "../../src/Money.ts";
import * as Rate from "../../src/Rate.ts";
import * as Rounding from "../../src/Rounding.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import * as Crediting from "../../src/tax/Crediting.ts";
import * as Settings from "../../src/tax/Settings.ts";
import { day, decimal, money, percent, show } from "../catalogue/fixtures.ts";
import { codeOf } from "./fixtures.ts";

const USD = Currency.make("USD");

const percentages = ["0", "5.5", "10", "33.333"];

const percentOf = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

/** A document, some credits of parts of its lines, and which of those are voided again. */
const Case = Schema.Struct({
  lines: Schema.Array(
    Schema.Struct({
      minor: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 400 })),
      code: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(5)),
  credits: Schema.Array(
    Schema.Struct({
      parts: Schema.Array(percentOf).check(Schema.isMaxLength(5)),
      isKept: Schema.Boolean,
    }),
  ).check(Schema.isMaxLength(6)),
  isTaxInclusive: Schema.Boolean,
  basis: Settings.Basis,
  mode: Rounding.RoundingMode,
  rate: Schema.Literals(["0.0067", "0.655", "1", "1.5", "149.37"]),
  to: Schema.Literals(["USD", "AUD", "JPY", "KWD"]),
});

const documentOf = ({
  lines,
  isTaxInclusive,
  basis,
  mode,
  rate,
  to,
}: Omit<typeof Case.Type, "credits">) =>
  Result.gen(function* () {
    const tax = yield* Calculation.calculate(
      Array.map(lines, ({ minor, code }, index) => ({
        id: String(index),
        amount: Money.fromMinorUnits(BigInt(minor), USD),
        code: codeOf(code),
        percentage: percent(percentages[code] ?? "0"),
      })),
      { currency: USD, isTaxInclusive, basis, mode },
    );
    const base = yield* Conversion.convert(
      tax,
      new ExchangeRate.ExchangeRate({
        from: USD,
        to: Currency.make(to),
        rate: new Rate.Rate({ value: decimal(to === "USD" ? "1" : rate) }),
        on: day("2026-06-30"),
        source: "test",
      }),
      mode,
    );

    return { tax, base, isTaxInclusive };
  });

/** A part of what is left of each line, rounded down. */
const partsOf = (
  document: Crediting.Document,
  earlier: ReadonlyArray<Crediting.Amounts>,
  parts: ReadonlyArray<number>,
) =>
  Result.all(
    Array.map(document.tax.lines, ({ id }, index) =>
      Result.map(Money.toMinorUnits(Crediting.leftOf(document, earlier, id)), (left) => ({
        id,
        amount: Money.fromMinorUnits((left * BigInt(parts[index] ?? 0)) / 100n, USD),
      })),
    ),
  );

const sumOf = (amounts: ReadonlyArray<Money.Money>) =>
  BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount));

/** What some credits come to, each figure that the document has too. */
const totalsOf = (document: Crediting.Document, credits: ReadonlyArray<Crediting.Amounts>) => {
  const pick = (read: (each: Crediting.Amounts) => ReadonlyArray<Money.Money>) => ({
    whole: sumOf(read(document)),
    credited: sumOf(Array.flatMap(credits, read)),
  });
  return [
    pick(({ tax }) => [tax.gross]),
    pick(({ tax }) => [tax.net]),
    pick(({ tax }) => [tax.tax]),
    pick(({ base }) => [base.gross]),
    pick(({ base }) => [base.tax]),
    ...Array.flatMap(document.tax.lines, ({ id }) => [
      pick(({ tax }) => Array.flatMap(tax.lines, (line) => (line.id === id ? [line.net] : []))),
      pick(({ tax }) => Array.flatMap(tax.lines, (line) => (line.id === id ? [line.tax] : []))),
    ]),
    ...Array.flatMap(document.base.codes, ({ taxCodeId }) => [
      pick(({ base }) =>
        Array.flatMap(base.codes, (code) => (code.taxCodeId === taxCodeId ? [code.tax] : [])),
      ),
    ]),
  ];
};

const addsUp = ({ base: { lines, codes, net, tax, gross } }: Crediting.Amounts) =>
  BigDecimal.equals(sumOf(Array.map(lines, (line) => line.net)), net.amount) &&
  BigDecimal.equals(sumOf(Array.map(codes, (code) => code.tax)), tax.amount) &&
  BigDecimal.equals(sumOf([net, tax]), gross.amount);

interface Credits {
  readonly all: ReadonlyArray<Crediting.Amounts>;
  readonly kept: ReadonlyArray<Crediting.Amounts>;
}

const start: Result.Result<Credits, BizError.BusinessRuleViolation> = Result.succeed({
  all: [],
  kept: [],
});

/** Every credit: each is of parts of what is left, and the last of all of it. */
const creditsOf = ({ credits, ...given }: typeof Case.Type) =>
  Result.flatMap(documentOf(given), (document) =>
    Result.map(
      Array.reduce(
        [...credits, { parts: [100, 100, 100, 100, 100], isKept: true }],
        start,
        (before, { parts, isKept }) =>
          Result.flatMap(before, ({ all, kept }) =>
            Result.map(
              Result.flatMap(partsOf(document, kept, parts), (lines) =>
                Crediting.credit(document, kept, lines, given.mode),
              ),
              (credit) => ({
                all: Array.append(all, credit),
                kept: isKept ? Array.append(kept, credit) : kept,
              }),
            ),
          ),
      ),
      (done) => ({ document, ...done }),
    ),
  );

describe("crediting a document", () => {
  it.effect("never comes to more than it, and to exactly the same once all of it is credited", () =>
    Effect.gen(function* () {
      expect(
        yield* counterexample(Arbitrary.schema(Case), (each) =>
          Effect.map(
            Effect.fromResult(creditsOf(each)),
            ({ document, all, kept }) =>
              Array.every(all, addsUp) &&
              Array.every(kept, (_, index) =>
                Array.every(totalsOf(document, kept.slice(0, index + 1)), ({ whole, credited }) =>
                  BigDecimal.isLessThanOrEqualTo(credited, whole),
                ),
              ) &&
              Array.every(totalsOf(document, kept), ({ whole, credited }) =>
                BigDecimal.equals(credited, whole),
              ),
          ),
        ),
      ).toEqual(Option.none());
    }),
  );

  it.effect("refuses more than is left of a line, and a line that is not on it", () =>
    Effect.gen(function* () {
      const document = yield* Effect.fromResult(
        documentOf({
          lines: [{ minor: 1000, code: 2 }],
          isTaxInclusive: false,
          basis: "line",
          mode: "half-from-zero",
          rate: "1.5",
          to: "AUD",
        }),
      );
      const credit = (id: string, amount: Money.Money, earlier: ReadonlyArray<Crediting.Amounts>) =>
        Crediting.credit(document, earlier, [{ id, amount }], "half-from-zero");
      const first = yield* Effect.fromResult(credit("0", money("6", USD), []));
      expect([show(first.tax.gross), show(first.base.gross)]).toEqual(["6.6 USD", "9.9 AUD"]);
      const refusals = [
        credit("0", money("4.01", USD), [first]),
        credit("0", money("4"), [first]),
        credit("0", money("-1", USD), [first]),
        credit("1", money("0", USD), []),
      ];
      expect(
        Array.map(refusals, (refusal) =>
          Result.match(refusal, { onSuccess: () => "credited", onFailure: ({ code }) => code }),
        ),
      ).toEqual(Array.makeBy(4, () => "tax.over-credited"));
    }),
  );
});
