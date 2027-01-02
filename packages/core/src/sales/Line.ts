/**
 * The lines of a quotation or a sales order: what is sold, for how much, and
 * how the price came about.
 *
 * See {@link LineInput} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Kit from "../catalogue/Kit.js";
import * as Product from "../catalogue/Product.js";
import * as Quote from "../catalogue/Quote.js";
import * as Decimal from "../Decimal.js";
import * as DimensionSet from "../DimensionSet.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import { fieldsOf } from "../internal/copying.js";

/** The most lines a document may have. */
export const maxLines = 500;

/** The id of a line. A quotation's line keeps its id in the order it becomes. */
export const LineId = Id.make("SalesLineId");

/** The id of a line. */
export type LineId = typeof LineId.Type;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());
/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** An amount of zero or more. */
export const Price = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "Price",
    title: "Price",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/** A decimal greater than zero. */
export const PositiveDecimal = Decimal.Decimal.check(
  Schema.makeFilter((amount: BigDecimal.BigDecimal) => BigDecimal.isPositive(amount), {
    identifier: "PositiveDecimal",
    title: "Positive decimal",
    description: "A decimal greater than zero",
    expected: "a decimal greater than zero",
  }),
);

/** A quantity greater than zero. */
export const PositiveQuantity = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
    identifier: "SoldQuantity",
    title: "Sold quantity",
    description: "A quantity greater than zero",
    expected: "a quantity greater than zero",
  }),
);

/**
 * How a line is fulfilled: `goods` and a `kit`'s components ship from stock, a
 * supplier ships `dropship` goods, and a `service` is marked delivered.
 */
export const Kind = Schema.Literals(["goods", "kit", "dropship", "service"]);

/** How a line is fulfilled. */
export type Kind = typeof Kind.Type;

/**
 * Whether a price below what staff may give alone was approved: `not-needed`,
 * `needed` or `given`.
 */
export const Approval = Schema.Literals(["not-needed", "needed", "given"]);

/** Whether a low price was approved. */
export type Approval = typeof Approval.Type;

/** Who set a line's price by hand, and why. */
export const ManualPrice = Schema.Struct({
  /** Why; `None` for a line that is only described, which no list prices. */
  reason: Schema.OptionFromNullOr(Text),
  /** The id of who set it. */
  by: Schema.String,
  /** When. */
  at: Schema.DateTimeUtcFromString,
});

/** Who set a line's price by hand, and why. */
export type ManualPrice = typeof ManualPrice.Type;

/** The fields a quotation's line and an order's have in common. */
export const lineFields = {
  /** Its id. */
  id: LineId,
  /** How it is fulfilled. */
  kind: Kind,
  /** The variant sold; `None` for a line that is only described. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** The variant's product. */
  productId: Schema.OptionFromNullOr(Product.ProductId),
  /** The variant's stock-keeping unit, as it was. */
  sku: Schema.OptionFromNullOr(Schema.String),
  /** What it is, for the customer: the product's name as it was, or what staff wrote. */
  description: Text,
  /** A remark on it for the customer. */
  note: Schema.OptionFromNullOr(Text),
  /** The customer's say on a kit's components. */
  selections: Schema.Array(Kit.Selection),
  /** How much of it; what was cancelled of an order's is not in it. */
  quantity: Quantity.NonNegativeQuantity,
  /** When the customer wants it, if that differs from the rest. */
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What one of the quantity's unit costs, before discounts. */
  unitPrice: Price,
  /** What all of it costs, before discounts. */
  gross: Money.Money,
  /** What discount rules took off the line. */
  discounts: Schema.Array(Quote.Discount),
  /** Its share of what came off the whole document, by a rule or by hand. */
  orderDiscount: Money.Money,
  /** What it comes to. */
  total: Money.Money,
  /** The estimated tax on it, where the host estimates any. */
  tax: Schema.OptionFromNullOr(Money.Money),
  /** Its tax category, for whoever works out the tax. */
  taxCategory: Schema.OptionFromNullOr(Text),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: DimensionSet.Field,
  /** What it would come to at the listed price, where there is one. */
  listTotal: Schema.OptionFromNullOr(Money.Money),
  /** Who set its price by hand; `None` when price lists did. */
  manualPrice: Schema.OptionFromNullOr(ManualPrice),
  /** Whether its price needed approval, and got it. */
  approval: Approval,
  /** Whether its price stays when the document is priced again: it was agreed on already. */
  isFixed: Schema.Boolean,
  /** How the price came about, for staff. */
  steps: Schema.Array(Quote.Step),
};

/** A line of a quotation. */
export class Line extends Schema.Class<Line, { readonly brand: unique symbol }>(
  "@effect-biz/sales/Line/Line",
)(lineFields) {}

const given = {
  /** A remark on it for the customer. */
  note: Schema.optionalKey(Text),
  /** When the customer wants it. */
  requestedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
};

/**
 * A line to add: a variant from the catalogue, or a `description` of something
 * that is not in it. A described line needs a `unitPrice`, and a price given
 * for a variant needs a `priceReason`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Line from "@thomasfosterau/effect-biz/sales/Line";
 *
 * const quantity = { amount: "2", unit: "HUR" };
 * const unitPrice = { amount: "95", currency: "AUD" };
 * const decode = Schema.decodeUnknownOption(Line.LineInput);
 * console.log(decode({ description: "Installation", quantity, unitPrice })._tag); // "Some"
 * // Nothing says what an hour of it costs.
 * console.log(decode({ description: "Installation", quantity })._tag); // "None"
 * ```
 */
export const LineInput = Schema.Struct({
  ...given,
  /** The variant sold. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is, when it is not in the catalogue. */
  description: Schema.optionalKey(Text),
  /** How much of it. */
  quantity: PositiveQuantity,
  /** The customer's say on a kit's components. */
  selections: Schema.optionalKey(Schema.Array(Kit.Selection)),
  /** The price of one, in place of the listed one. */
  unitPrice: Schema.optionalKey(Price),
  /** Why it is not the listed price. */
  priceReason: Schema.optionalKey(Text),
  /** The tax category of a described line. */
  taxCategory: Schema.optionalKey(Text),
  /** Whether a supplier ships it to the customer. */
  isDropship: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter(
    ({ variantId, description, unitPrice, priceReason }) => {
      if ((variantId === undefined) === (description === undefined)) {
        return "Give a variant or a description, and not both";
      }
      if (variantId === undefined)
        return unitPrice !== undefined || "A described line needs a price";
      return (
        (unitPrice === undefined) === (priceReason === undefined) || "Give a price with its reason"
      );
    },
    {
      identifier: "LineInput",
      title: "Line",
      description: "A variant or a described thing, with a price where no list gives one",
      expected: "a variant or a described thing with its price",
    },
  ),
);

/** A line to add. */
export type LineInput = typeof LineInput.Type;

/** What to change of a line: a field left out stays as it is, and `None` unsets one. */
export const LineUpdate = Schema.Struct({
  /** How much of it. */
  quantity: Schema.optionalKey(PositiveQuantity),
  /** What it is: only of a line that is not in the catalogue. */
  description: Schema.optionalKey(Text),
  /** The price of one; `None` goes back to the listed price. */
  unitPrice: Schema.optionalKey(Schema.OptionFromNullOr(Price)),
  /** Why it is not the listed price. */
  priceReason: Schema.optionalKey(Text),
  /** A remark on it for the customer. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** When the customer wants it. */
  requestedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** What else its figures are told apart by, in place of all that it has. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
});

/** What to change of a line. */
export type LineUpdate = typeof LineUpdate.Type;

/** What staff take off a whole document, shared over the lines whose price is not fixed. */
export const Discount = Schema.Struct({
  /** How much: a part of the lines' total, or an amount in the document's currency. */
  off: Schema.Union([
    Schema.TaggedStruct("Percentage", {
      /** The part, from 0 to 100. */
      percentage: Product.Fraction,
    }),
    Schema.TaggedStruct("Amount", {
      /** The amount. */
      amount: Price,
    }),
  ]),
  /** Why. */
  reason: Text,
});

/** What staff take off a whole document. */
export type Discount = typeof Discount.Type;

/** What a document's lines come to. */
export class Totals extends Schema.Class<Totals, { readonly brand: unique symbol }>(
  "@effect-biz/sales/Line/Totals",
)({
  /** The lines with their own discounts. */
  subtotal: Money.Money,
  /** What came off the document as a whole. */
  discount: Money.Money,
  /** The subtotal less the discount: with tax or without, as the document's prices are. */
  total: Money.Money,
  /** The estimated tax, where the host estimates any. */
  tax: Schema.OptionFromNullOr(Money.Money),
  /** What the customer would pay: the total, and the tax when the prices are without it. */
  payable: Money.Money,
  /** `payable` in the company's base currency, at `exchangeRate`. */
  basePayable: Money.Money,
  /** The rate to the base currency on the document's date. */
  exchangeRate: ExchangeRate.ExchangeRate,
}) {}

/** Whether any line's price waits for approval. */
export const needsApproval = (lines: ReadonlyArray<{ readonly approval: Approval }>): boolean =>
  lines.some(({ approval }) => approval === "needed");

/** A line whose price was approved, if it needed to be. */
export const approved = (line: Line): Line =>
  line.approval === "needed" ? new Line({ ...fieldsOf(line), approval: "given" }) : line;

/** A line's total with the estimated tax on it, when prices are without it. */
export const payableOf = (
  { total, tax }: Pick<Line, "total" | "tax">,
  isTaxInclusive: boolean,
): Money.Money =>
  Option.match(tax, {
    onNone: () => total,
    onSome: ({ amount }) =>
      isTaxInclusive ? total : Money.make(BigDecimal.sum(total.amount, amount), total.currency),
  });
