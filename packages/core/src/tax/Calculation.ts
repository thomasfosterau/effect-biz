/**
 * The tax on a document's lines, as pure arithmetic: which prices include the
 * tax, and whether it is rounded for each line or for the document.
 *
 * A document comes to the same whether its prices include the tax or not: the
 * lines before tax, taxed, give amounts with tax that are taken apart into
 * the same net and tax again.
 *
 * See {@link calculate} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";
import * as Percentage from "../Percentage.js";
import * as Rounding from "../Rounding.js";
import type * as Settings from "./Settings.js";
import * as TaxCode from "./TaxCode.js";

const taxed = {
  /** The tax code. */
  taxCodeId: TaxCode.TaxCodeId,
  /** What the tax code is named by. */
  code: TaxCode.Code,
  /** How it is taxed. */
  kind: TaxCode.Kind,
  /** The rate on the document's day. */
  percentage: Percentage.Percentage,
};

const amounts = {
  /** What it comes to before tax. */
  net: Money.Money,
  /** The tax on it. */
  tax: Money.Money,
  /** What it comes to with the tax. */
  gross: Money.Money,
};

/** The tax on a document. */
export class Calculation extends Schema.Class<Calculation, { readonly brand: unique symbol }>(
  "@effect-biz/tax/Calculation/Calculation",
)({
  /** The tax on each line, in the order they were given. */
  lines: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString, ...taxed, ...amounts })),
  /** The tax of each code, for a tax invoice, a return and the ledger. */
  codes: Schema.Array(Schema.Struct({ ...taxed, ...amounts })),
  ...amounts,
}) {}

/** A line with its tax. */
export type TaxedLine = Calculation["lines"][number];

/** What an amount comes to before its tax and with it, given the tax and whether it has it in it. */
export const split = (
  amount: BigDecimal.BigDecimal,
  tax: BigDecimal.BigDecimal,
  { currency, isTaxInclusive }: Pick<Terms, "currency" | "isTaxInclusive">,
): Pick<TaxedLine, "net" | "tax" | "gross"> => ({
  net: Money.make(isTaxInclusive ? BigDecimal.subtract(amount, tax) : amount, currency),
  tax: Money.make(tax, currency),
  gross: Money.make(isTaxInclusive ? amount : BigDecimal.sum(amount, tax), currency),
});

/** Adds up lines in a currency whose tax is known, for each code and in all. */
export const fromLines = (
  currency: Currency.CurrencyCode,
  lines: ReadonlyArray<TaxedLine>,
): Calculation => {
  const sumOf = (parts: ReadonlyArray<Money.Money>) =>
    Money.make(BigDecimal.sumAll(Array.map(parts, ({ amount }) => amount)), currency);
  const totalOf = (parts: ReadonlyArray<TaxedLine>) => ({
    net: sumOf(Array.map(parts, ({ net }) => net)),
    tax: sumOf(Array.map(parts, ({ tax }) => tax)),
    gross: sumOf(Array.map(parts, ({ gross }) => gross)),
  });
  const codes = Array.map(
    Array.dedupeWith(lines, (left, right) => left.taxCodeId === right.taxCodeId),
    ({ taxCodeId, code, kind, percentage }) => ({
      taxCodeId,
      code,
      kind,
      percentage,
      ...totalOf(Array.filter(lines, (each) => each.taxCodeId === taxCodeId)),
    }),
  );
  return new Calculation({ lines, codes, ...totalOf(lines) });
};

/** A line to tax, with its code and the rate of the document's day. */
export interface Line {
  /** What tells it from the others. */
  readonly id: string;
  /** What it comes to, in whole minor units, with the tax or without it. */
  readonly amount: Money.Money;
  /** Its tax code. */
  readonly code: Pick<TaxCode.TaxCode, "id" | "code" | "kind">;
  /** The rate. */
  readonly percentage: Percentage.Percentage;
}

/** What the tax on a document's lines depends on besides them. */
export interface Terms {
  /** The currency of every amount. */
  readonly currency: Currency.CurrencyCode;
  /** Whether the amounts include the tax. */
  readonly isTaxInclusive: boolean;
  /** What tax is rounded for. */
  readonly basis: Settings.Basis;
  /** How it is rounded, to the currency's minor units. */
  readonly mode: Rounding.RoundingMode;
}

/** The tax that is in, or on top of, an amount. */
const taxOn = (
  amount: BigDecimal.BigDecimal,
  percentage: Percentage.Percentage,
  { currency, isTaxInclusive, mode }: Terms,
): BigDecimal.BigDecimal => {
  const factor = Percentage.toFactor(percentage);
  return Option.getOrElse(
    Decimal.divide(
      BigDecimal.multiply(amount, factor),
      // An amount with the tax is of 100% and the rate, so this is never zero.
      isTaxInclusive ? BigDecimal.sum(Decimal.one, factor) : Decimal.one,
      new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) }),
    ),
    () => Decimal.zero,
  );
};

/**
 * The tax on a document's lines. Amounts are in whole minor units
 * (`core.money-scale`) of the document's currency
 * (`core.currency-mismatch`).
 *
 * By `line`, the tax of each line is rounded and added up. By `document`, the
 * tax of all the lines of a code is rounded once, and each line gets the
 * difference that it makes, so that they add up to it.
 *
 * @example
 * ```ts
 * import { BigDecimal, Result } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Calculation from "@thomasfosterau/effect-biz/tax/Calculation";
 * import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
 *
 * const aud = Currency.make("AUD");
 * const id = TaxCode.TaxCodeId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const line = {
 *   amount: Money.make(Decimal.make("0.55"), aud),
 *   code: { id, code: "GST", kind: "taxable" },
 *   percentage: new Percentage.Percentage({ value: Decimal.make("10") }),
 * } as const;
 *
 * const taxBy = (basis: "line" | "document") => {
 *   const { tax } = Result.getOrThrow(
 *     Calculation.calculate([{ id: "1", ...line }, { id: "2", ...line }], {
 *       currency: aud,
 *       isTaxInclusive: false,
 *       basis,
 *       mode: "half-from-zero",
 *     }),
 *   );
 *   return BigDecimal.format(tax.amount);
 * };
 *
 * console.log(taxBy("line"), taxBy("document")); // "0.12" "0.11"
 * ```
 */
export const calculate = (
  lines: ReadonlyArray<Line>,
  terms: Terms,
): Result.Result<Calculation, BizError.BusinessRuleViolation> => {
  const { currency, basis } = terms;
  const nothing = HashMap.empty<TaxCode.TaxCodeId, BigDecimal.BigDecimal>();

  return Result.gen(function* () {
    yield* Money.sum(
      currency,
      Array.map(lines, ({ amount }) => amount),
    );
    yield* Result.all(Array.map(lines, ({ amount }) => Money.toMinorUnits(amount)));

    // By document, a line's tax is what it adds to the tax of the lines before it of its code.
    const [, done] = Array.mapAccum(lines, nothing, (sums, { id, amount, code, percentage }) => {
      const before = Option.getOrElse(HashMap.get(sums, code.id), () => Decimal.zero);
      const after = BigDecimal.sum(before, amount.amount);
      const tax = BigDecimal.subtract(
        taxOn(after, percentage, terms),
        taxOn(before, percentage, terms),
      );
      return [
        basis === "line" ? sums : HashMap.set(sums, code.id, after),
        {
          id,
          taxCodeId: code.id,
          code: code.code,
          kind: code.kind,
          percentage,
          ...split(amount.amount, tax, terms),
        },
      ];
    });
    return fromLines(currency, done);
  });
};
