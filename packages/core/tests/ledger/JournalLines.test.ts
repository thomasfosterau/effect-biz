import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Currency from "../../src/Currency.ts";
import * as DimensionSet from "../../src/DimensionSet.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as Account from "../../src/ledger/Account.ts";
import * as AccountMapping from "../../src/ledger/AccountMapping.ts";
import * as JournalLines from "../../src/ledger/JournalLines.ts";
import * as Money from "../../src/Money.ts";
import * as Rate from "../../src/Rate.ts";
import { counterexample } from "../../../../tests/properties.ts";
import { AUD, day, decimal } from "../catalogue/fixtures.ts";

const USD = Currency.make("USD");
const purpose = AccountMapping.Purpose.make("shop.takings");

const categories = ["1", "2", "3"];

const rules = Array.map(categories, (productCategory) => ({
  purpose,
  when: { productCategory },
  accountId: Account.AccountId.make(productCategory),
}));

const Given = Schema.Array(
  Schema.Struct({
    productCategory: Schema.Literals(["1", "2", "3"]),
    minor: Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 })),
  }),
).check(Schema.isMaxLength(8));

const cents = (amount: number, currency = AUD) => Money.fromMinorUnits(BigInt(amount), currency);

const signed = ({ side, amount }: { readonly side: string; readonly amount: Money.Money }) =>
  side === "debit" ? amount.amount : BigDecimal.negate(amount.amount);

describe("the lines of a journal", () => {
  it.effect("balance when what is posted does, with one for each side of an account", () =>
    Effect.gen(function* () {
      expect(
        yield* counterexample(Arbitrary.schema(Given), (given) => {
          const rest = -Array.reduce(given, 0, (sum, { minor }) => sum + minor);
          const parts = Array.map(
            [...given, { productCategory: "1", minor: rest }],
            ({ productCategory, minor }) => ({
              purpose,
              facts: { productCategory },
              amount: cents(minor),
            }),
          );
          return Effect.map(Effect.fromResult(JournalLines.make(parts, rules)), (lines) => {
            const sides = Array.map(lines, ({ accountId, side }) => `${accountId} ${side}`);
            return (
              BigDecimal.isZero(BigDecimal.sumAll(Array.map(lines, signed))) &&
              Array.dedupe(sides).length === sides.length &&
              Array.every(lines, ({ amount }) => BigDecimal.isPositive(amount.amount))
            );
          });
        }),
      ).toEqual(Option.none());
    }),
  );

  it.effect("are apart by their dimensions, whatever order those are named in", () =>
    Effect.gen(function* () {
      const shop = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001");
      const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000002");
      const part = (minor: number, dimensions?: DimensionSet.DimensionSet) => ({
        purpose,
        facts: { productCategory: "1" },
        amount: cents(minor),
        ...(dimensions !== undefined && { dimensions }),
      });
      const lines = yield* Effect.fromResult(
        JournalLines.make(
          [
            part(10, { "cost-centre": shop, project: tower }),
            part(1),
            part(200, { project: tower }),
            part(5, { project: tower, "cost-centre": shop }),
            part(2, {}),
            part(-218),
          ],
          rules,
        ),
      );
      expect(
        Array.map(lines, ({ side, amount, dimensions = {} }) => [
          side,
          BigDecimal.format(amount.amount),
          DimensionSet.keyOf(dimensions),
        ]),
      ).toEqual([
        ["debit", "0.03", ""],
        ["debit", "0.15", `cost-centre=${shop};project=${tower}`],
        ["debit", "2", `project=${tower}`],
        ["credit", "2.18", ""],
      ]);
    }),
  );

  it.effect("keep what it was in its own currency, and never below zero", () =>
    Effect.gen(function* () {
      const rate = new ExchangeRate.ExchangeRate({
        from: USD,
        to: AUD,
        rate: new Rate.Rate({ value: decimal("1.5") }),
        on: day("2026-06-30"),
        source: "manual",
      });
      const part = (productCategory: string, amount: number, original: number) => ({
        purpose,
        facts: { productCategory },
        amount: cents(amount),
        original: { amount: cents(original, USD), rate },
      });
      const lines = yield* Effect.fromResult(
        JournalLines.make(
          // A cent of rounding leaves the second on the other side from what it was.
          [part("1", 150, 100), part("2", 1, -1), part("3", -151, -99), part("3", 0, 1)],
          rules,
        ),
      );
      expect(
        Array.map(lines, ({ side, amount, base }) => [
          side,
          BigDecimal.format(amount.amount),
          amount.currency,
          base === undefined ? "none" : BigDecimal.format(base.amount),
        ]),
      ).toEqual([
        ["debit", "1", "USD", "1.5"],
        ["debit", "0", "USD", "0.01"],
        ["credit", "0.99", "USD", "1.51"],
      ]);
    }),
  );
});
