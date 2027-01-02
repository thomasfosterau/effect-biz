/** What a quotation or an order wants of its lines, and what staff change of their prices. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Address from "../../Address.js";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import type * as Quote from "../../catalogue/Quote.js";
import type * as Currency from "../../Currency.js";
import * as DimensionSet from "../../DimensionSet.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import type * as Party from "../../party/Party.js";
import * as Percentage from "../../Percentage.js";
import type * as Rounding from "../../Rounding.js";
import * as Line from "../Line.js";
import { less, policyFor, totalOf } from "./amounts.js";
import { fieldsOf } from "../../internal/copying.js";

/** Who set a price, and when. */
export interface Stamp {
  readonly by: string;
  readonly at: DateTime.Utc;
}

/** What a document says of how its lines are priced. */
export interface Terms {
  readonly customerId: Party.PartyId;
  readonly channel: Option.Option<string>;
  readonly currency: Currency.CurrencyCode;
  /** Whether prices include tax, when the document says; else as its price lists do. */
  readonly isTaxInclusive: Option.Option<boolean>;
  /** The day to price on. */
  readonly pricedOn: CalendarDate.CalendarDate;
  readonly discount: Option.Option<Line.Discount>;
  readonly shipTo: Option.Option<Address.Address>;
}

/** A line to price. Its `fixed` amounts, for `from` of it, stay in proportion. */
export interface Wanted {
  readonly id: Line.LineId;
  readonly variantId: Option.Option<Product.VariantId>;
  readonly description: string;
  readonly note: Line.Line["note"];
  readonly selections: Line.Line["selections"];
  readonly quantity: Line.Line["quantity"];
  readonly requestedOn: Line.Line["requestedOn"];
  readonly dimensions: Line.Line["dimensions"];
  readonly taxCategory: Option.Option<string>;
  readonly isDropship: boolean;
  /** The price set by hand. */
  readonly manual: Option.Option<{
    readonly unitPrice: Money.Money;
    readonly price: Line.ManualPrice;
  }>;
  readonly fixed: Option.Option<Line.Line>;
}

/** What is wanted by a line to add. */
export const wantedOf = (id: Line.LineId, input: Line.LineInput, { by, at }: Stamp): Wanted => ({
  id,
  variantId: Option.fromUndefinedOr(input.variantId),
  description: input.description ?? "",
  note: Option.fromUndefinedOr(input.note),
  selections: input.selections ?? [],
  quantity: input.quantity,
  requestedOn: Option.fromUndefinedOr(input.requestedOn),
  dimensions: input.dimensions ?? DimensionSet.empty,
  taxCategory: Option.fromUndefinedOr(input.taxCategory),
  isDropship: input.isDropship ?? false,
  manual: Option.map(Option.fromUndefinedOr(input.unitPrice), (unitPrice) => ({
    unitPrice,
    price: { reason: Option.fromUndefinedOr(input.priceReason), by, at },
  })),
  fixed: Option.none(),
});

/** What is wanted by a line as it is. */
export const keptOf = (line: Line.Line): Wanted => ({
  ...fieldsOf(line),
  isDropship: line.kind === "dropship",
  manual: Option.map(line.manualPrice, (price) => ({ unitPrice: line.unitPrice, price })),
  fixed: Option.liftPredicate(line, ({ isFixed }) => isFixed),
});

/** What is wanted by a line whose price was agreed on, whatever set it. */
export const agreedOf = (line: Line.Line): Wanted => ({
  ...keptOf(line),
  fixed: Option.some(line),
});

/** What is wanted by a line with changes to it. */
export const changedOf = (
  line: Line.Line,
  { unitPrice, priceReason, description, ...rest }: Line.LineUpdate,
  { by, at }: Stamp,
): Result.Result<Wanted, BizError.ValidationError> => {
  const kept = keptOf(line);
  const isDescribed = Option.isNone(line.variantId);
  if (description !== undefined && !isDescribed) {
    return Result.fail(BizError.invalid(["description"], "The catalogue describes this line"));
  }
  const changed = {
    ...kept,
    ...rest,
    description: description ?? line.description,
  };
  if (unitPrice === undefined) {
    return priceReason === undefined
      ? Result.succeed(changed)
      : Result.fail(BizError.invalid(["priceReason"], "Give a reason with its price"));
  }
  if (Option.isNone(unitPrice)) {
    return isDescribed
      ? Result.fail(BizError.invalid(["unitPrice"], "No price list has a described line"))
      : Result.succeed({ ...changed, manual: Option.none(), fixed: Option.none() });
  }
  return isDescribed || priceReason !== undefined
    ? Result.succeed({
        ...changed,
        manual: Option.some({
          unitPrice: unitPrice.value,
          price: { reason: Option.fromUndefinedOr(priceReason), by, at },
        }),
        fixed: Option.none(),
      })
    : Result.fail(BizError.invalid(["priceReason"], "Say why it is not the listed price"));
};

/** What a document's lines came to. */
export interface Drafted {
  readonly lines: ReadonlyArray<Line.Line>;
  readonly isTaxInclusive: boolean;
  readonly totals: Line.Totals;
  /** How the discounts of the whole document came about. */
  readonly steps: ReadonlyArray<Quote.Step>;
}

/** How a line for a product is fulfilled. */
export const kindOf = ({ kind }: Product.Product, isDropship: boolean): Line.Kind => {
  if (isDropship) return "dropship";
  return kind === "kit" || kind === "service" ? kind : "goods";
};

const amountOff = (
  { off }: Line.Discount,
  total: Money.Money,
  mode: Rounding.RoundingMode,
): Result.Result<Money.Money, BizError.ValidationError> =>
  Match.valueTags(off, {
    Percentage: ({ percentage }) =>
      Result.succeed(
        Money.make(
          Percentage.of(total.amount, percentage, policyFor(mode, total.currency)),
          total.currency,
        ),
      ),
    Amount: ({ amount }) =>
      amount.currency === total.currency &&
      BigDecimal.isLessThanOrEqualTo(amount.amount, total.amount)
        ? Result.succeed(amount)
        : Result.fail(
            BizError.invalid(["discount"], "More than the lines it is off, or another currency"),
          ),
  });

/** Takes a discount set by hand off the lines whose price is not kept. */
export const discounted = (
  lines: ReadonlyArray<Line.Line>,
  isKept: (line: Line.Line) => boolean,
  discount: Option.Option<Line.Discount>,
  currency: Currency.CurrencyCode,
  mode: Rounding.RoundingMode,
): Result.Result<
  ReadonlyArray<Line.Line>,
  BizError.ValidationError | BizError.BusinessRuleViolation
> =>
  Result.gen(function* () {
    if (Option.isNone(discount)) return lines;
    const open = Array.map(lines, (line) => (isKept(line) ? Money.zero(currency) : line.total));
    const amount = yield* amountOff(discount.value, totalOf(currency, open), mode);
    if (Money.isZero(amount) || !Array.isReadonlyArrayNonEmpty(open)) return lines;
    const shares = yield* Money.allocate(
      amount,
      Array.map(open, (each) => each.amount),
      policyFor(mode, currency),
    );

    return Array.zipWith(lines, shares, (line, off) =>
      Money.isZero(off)
        ? line
        : new Line.Line({
            ...fieldsOf(line),
            orderDiscount: totalOf(currency, [line.orderDiscount, off]),
            total: less(line.total, off),
          }),
    );
  });

/** Whether a line's price is lower than staff may give without approval. */
export const approvalOf = (
  line: Line.Line,
  largest: Option.Option<Percentage.Percentage>,
): Line.Approval => {
  if (Option.isNone(largest) || Option.isNone(line.variantId)) return "not-needed";
  // The least it may come to; nobody can tell without a listed price.
  const isLow = Option.match(line.listTotal, {
    onNone: () => true,
    onSome: (listed) =>
      BigDecimal.isLessThan(
        line.total.amount,
        BigDecimal.multiply(
          listed.amount,
          BigDecimal.subtract(Decimal.one, Percentage.toFactor(largest.value)),
        ),
      ),
  });
  return isLow ? "needed" : "not-needed";
};
