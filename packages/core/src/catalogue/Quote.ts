/**
 * What a price is asked for with, and what is answered: each line's price,
 * what came off it, and why.
 *
 * See {@link explain} for an example.
 *
 * @module
 */

import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as Party from "../party/Party.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as ConfiguredPrices from "./ConfiguredPrices.js";
import * as DiscountRule from "./DiscountRule.js";
import * as Kit from "./Kit.js";
import * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";
import * as Product from "./Product.js";

/** The most lines one request may have. */
export const maxLines = 500;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Something to price, and how much of it. */
export const LineRequest = Schema.Struct({
  /** The variant. */
  variantId: Product.VariantId,
  /** How much of it, in any unit its product converts. */
  quantity: Quantity.Quantity.check(
    Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
      identifier: "BoughtQuantity",
      title: "Bought quantity",
      description: "A quantity greater than zero",
      expected: "a quantity greater than zero",
    }),
  ),
  /** The buyer's say on a kit's components. */
  selections: Schema.optionalKey(Schema.Array(Kit.Selection)),
  /**
   * What the options of a configuration that is not a variant yet add to the
   * price. The line is then priced as a new variant of the product that
   * `variantId` is of.
   */
  additions: Schema.optionalKey(Schema.Array(ConfiguredPrices.Addition)),
});

/** Something to price, and how much of it. */
export type LineRequest = typeof LineRequest.Type;

/** What to price, for whom and on which day, at the current company's prices. */
export const Request = Schema.Struct({
  /** The customer. Without one, only what is for everyone holds, or for the group given. */
  customerId: Schema.optionalKey(Party.PartyId),
  /** The group to price for: the one in the customer's profile by default. */
  group: Schema.optionalKey(Text),
  /** The channel they buy on, by the host's name. */
  channel: Schema.optionalKey(Text),
  /** The currency to price in. */
  currency: Currency.CurrencyCode,
  /** The day to price on. */
  on: CalendarDate.CalendarDate,
  /** Whether to look only at price lists that include tax, or only at those that do not: at both by default. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** What to price: one line, or an order's lines together. */
  lines: Schema.NonEmptyArray(LineRequest).check(Schema.isMaxLength(maxLines)),
});

/** What to price, for whom and on which day. */
export type Request = typeof Request.Type;

/** One step of how a price came about. */
export const Step = Schema.Struct({
  /** What kind of thing it is about. */
  kind: Schema.Literals([
    "list",
    "item",
    "option",
    "base",
    "exchange-rate",
    "component",
    "kit",
    "discount",
  ]),
  /** The id of the price list, item, component or rule it is about. */
  id: Schema.OptionFromNullOr(Schema.String),
  /** What it did, in words for a member of staff. */
  text: Schema.String,
});

/** One step of how a price came about. */
export type Step = typeof Step.Type;

/** What a rule took off. */
export const Discount = Schema.Struct({
  /** The rule. */
  discountRuleId: DiscountRule.DiscountRuleId,
  /** What it is called. */
  name: Schema.String,
  /** What came off. */
  amount: Money.Money,
});

/** What a rule took off. */
export type Discount = typeof Discount.Type;

/** A line with its price. */
export const PricedLine = Schema.Struct({
  /** The variant. */
  variantId: Product.VariantId,
  /** Its product. */
  productId: Product.ProductId,
  /** How much of it. */
  quantity: Quantity.Quantity,
  /** What one of the quantity's unit costs, before discounts. */
  unitPrice: Money.Money,
  /** What all of it costs, before discounts. */
  gross: Money.Money,
  /** What came off the line, in the order it did. */
  discounts: Schema.Array(Discount),
  /** Its share of what came off the order. */
  orderDiscount: Money.Money,
  /** What it comes to. */
  total: Money.Money,
  /** The product's tax category, for whoever works out the tax. */
  taxCategory: Schema.OptionFromNullOr(Schema.String),
  /** The price list its price is from; `None` for a kit priced by its components. */
  priceListId: Schema.OptionFromNullOr(PriceList.PriceListId),
  /** The item of that list, or of one it is based on. */
  priceListItemId: Schema.OptionFromNullOr(PriceListItem.PriceListItemId),
  /** How the price came about, step by step. */
  steps: Schema.Array(Step),
});

/** A line with its price. */
export type PricedLine = typeof PricedLine.Type;

/** What was asked for, priced. */
export const Quote = Schema.Struct({
  /** The currency of every amount. */
  currency: Currency.CurrencyCode,
  /** Whether the amounts include tax. */
  isTaxInclusive: Schema.Boolean,
  /** The lines, in the order they were asked for. */
  lines: Schema.Array(PricedLine),
  /** What the lines come to with their own discounts. */
  subtotal: Money.Money,
  /** What came off the order as a whole, in the order it did. Each line's `orderDiscount` is its share. */
  discounts: Schema.Array(Discount),
  /** What it all comes to. */
  total: Money.Money,
  /** How the order's own discounts came about. */
  steps: Schema.Array(Step),
});

/** What was asked for, priced. */
export type Quote = typeof Quote.Type;

/**
 * How a price came about, as text with a line for each step. It names price
 * lists, groups and markups: it is for staff, not for the customer.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
 *
 * const steps: ReadonlyArray<Quote.Step> = [
 *   { kind: "list", id: Option.none(), text: "Retail is for everyone" },
 *   { kind: "item", id: Option.none(), text: "Retail: 10 AUD for 1 EA" },
 * ];
 * console.log(Quote.explain({ steps })); // "Retail is for everyone\nRetail: 10 AUD for 1 EA"
 * ```
 */
export const explain = ({ steps }: { readonly steps: ReadonlyArray<Step> }): string =>
  Array.join(
    Array.map(steps, ({ text }) => text),
    "\n",
  );
