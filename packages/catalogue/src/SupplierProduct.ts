/**
 * What a supplier's terms for a product are: their code for it, the unit they
 * sell it in, how much they sell at least, how long it takes and what it
 * costs.
 *
 * See {@link offerOf} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type { BusinessRuleViolation } from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Product from "./Product.js";
import * as Unit from "./Unit.js";
import * as Validity from "./Validity.js";

/** The kind of entity a supplier's terms are: what errors, events and policies name. */
export const ENTITY = "SupplierProduct";

/** The id of a supplier's terms for a product. */
export const SupplierProductId = Id.make("SupplierProductId");

/** The id of a supplier's terms for a product. */
export type SupplierProductId = typeof SupplierProductId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** An amount of money that is not below zero. */
export const Price = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "Price",
    title: "Price",
    description: "An amount of money that is not below zero",
    expected: "an amount of money that is not below zero",
  }),
);

/** What a supplier charges, for one of the unit they sell in. */
export const SupplierPrice = Schema.Struct({
  /** What one costs. */
  price: Price,
  /** The least to order for this price: any quantity by default. */
  minimumQuantity: Schema.optionalKey(Unit.PositiveDecimal),
  /** The days it holds. */
  validity: Validity.Validity,
});

/** What a supplier charges. */
export type SupplierPrice = typeof SupplierPrice.Type;

/** What was last paid for one of the unit the supplier sells in. */
export const LastPrice = Schema.Struct({
  /** What one cost. */
  price: Price,
  /** When it was bought. */
  on: CalendarDate.CalendarDate,
});

/** What was last paid. */
export type LastPrice = typeof LastPrice.Type;

/** How soon a supplier is turned to: the lowest first. */
const Priority = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const LeadTime = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3650 }));

/** One supplier's terms for one variant. */
export class SupplierProduct extends Schema.Class<
  SupplierProduct,
  { readonly brand: unique symbol }
>("@effect-biz-catalogue/SupplierProduct/SupplierProduct")({
  /** Its id. */
  id: SupplierProductId,
  /** Who supplies it. */
  supplierId: Party.PartyId,
  /** The product. */
  productId: Product.ProductId,
  /** The variant they supply. */
  variantId: Product.VariantId,
  /** Their code for it. */
  supplierSku: Schema.OptionFromNullOr(Text),
  /** What they call it. */
  description: Schema.OptionFromNullOr(Text),
  /** The unit they sell it in. */
  unit: Quantity.UnitCode,
  /** How many of the product's base unit one of that holds, when that is not what the product says. */
  contents: Schema.OptionFromNullOr(Unit.PositiveDecimal),
  /** The least they sell, in their unit. */
  minimumQuantity: Schema.OptionFromNullOr(Unit.PositiveDecimal),
  /** What an order must be a multiple of, in their unit. */
  multiple: Schema.OptionFromNullOr(Unit.PositiveDecimal),
  /** How many days an order takes. */
  leadTimeDays: Schema.OptionFromNullOr(LeadTime),
  /** What they charge. */
  prices: Schema.Array(SupplierPrice),
  /** What was last paid them. */
  lastPrice: Schema.OptionFromNullOr(LastPrice),
  /** Whether they are turned to before any who is not preferred. */
  isPreferred: Schema.Boolean,
  /** How soon they are turned to among the rest: the lowest first. */
  priority: Priority,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What entering a supplier's terms takes. */
export const CreateInput = Schema.Struct({
  /** Who supplies it. */
  supplierId: Party.PartyId,
  /** The variant they supply. */
  variantId: Product.VariantId,
  /** Their code for it. */
  supplierSku: Schema.optionalKey(Text),
  /** What they call it. */
  description: Schema.optionalKey(Text),
  /** The unit they sell it in: the product's purchase unit, else its base unit, by default. */
  unit: Schema.optionalKey(Quantity.UnitCode),
  /** How many of the product's base unit one of that holds, when that is not what the product says. */
  contents: Schema.optionalKey(Unit.PositiveDecimal),
  /** The least they sell, in their unit. */
  minimumQuantity: Schema.optionalKey(Unit.PositiveDecimal),
  /** What an order must be a multiple of, in their unit. */
  multiple: Schema.optionalKey(Unit.PositiveDecimal),
  /** How many days an order takes. */
  leadTimeDays: Schema.optionalKey(LeadTime),
  /** What they charge. */
  prices: Schema.optionalKey(Schema.Array(SupplierPrice)),
  /** Whether they are turned to first: no by default. */
  isPreferred: Schema.optionalKey(Schema.Boolean),
  /** How soon they are turned to among the rest: 0 by default. */
  priority: Schema.optionalKey(Priority),
});

/** What entering a supplier's terms takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a supplier's terms takes. What is left out stays; `None` clears; `prices` replaces them all. */
export const UpdateInput = Schema.Struct({
  /** Their code for it. */
  supplierSku: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** What they call it. */
  description: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** The unit they sell it in. */
  unit: Schema.optionalKey(Quantity.UnitCode),
  /** How many of the product's base unit one of that holds. */
  contents: Schema.optionalKey(Schema.OptionFromNullOr(Unit.PositiveDecimal)),
  /** The least they sell, in their unit. */
  minimumQuantity: Schema.optionalKey(Schema.OptionFromNullOr(Unit.PositiveDecimal)),
  /** What an order must be a multiple of, in their unit. */
  multiple: Schema.optionalKey(Schema.OptionFromNullOr(Unit.PositiveDecimal)),
  /** How many days an order takes. */
  leadTimeDays: Schema.optionalKey(Schema.OptionFromNullOr(LeadTime)),
  /** What they charge. */
  prices: Schema.optionalKey(Schema.Array(SupplierPrice)),
  /** What was last paid them, which purchasing records. */
  lastPrice: Schema.optionalKey(Schema.OptionFromNullOr(LastPrice)),
  /** Whether they are turned to first. */
  isPreferred: Schema.optionalKey(Schema.Boolean),
  /** How soon they are turned to among the rest. */
  priority: Schema.optionalKey(Priority),
});

/** What updating a supplier's terms takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** The order suppliers are turned to: the preferred, then by priority, then the first entered. */
export const Rank: O.Order<SupplierProduct> = O.combineAll([
  O.mapInput(O.flip(O.Boolean), ({ isPreferred }: SupplierProduct) => isPreferred),
  O.mapInput(O.Number, ({ priority }: SupplierProduct) => priority),
  O.mapInput(O.String, ({ id }: SupplierProduct) => id),
]);

/** What is wanted of a supplier. */
export const OfferRequest = Schema.Struct({
  /** The variant. */
  variantId: Product.VariantId,
  /** How much of it, in any unit that converts. */
  quantity: Quantity.Quantity.check(
    Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
      identifier: "WantedQuantity",
      title: "Wanted quantity",
      description: "A quantity greater than zero",
      expected: "a quantity greater than zero",
    }),
  ),
  /** The currency to pay in. */
  currency: Money.Money.fields.currency,
  /** The day to order. */
  on: CalendarDate.CalendarDate,
});

/** What is wanted of a supplier. */
export type OfferRequest = typeof OfferRequest.Type;

/** What a supplier would sell, and for how much. */
export const Offer = Schema.Struct({
  /** The terms it is on. */
  supplierProductId: SupplierProductId,
  /** Who would supply it. */
  supplierId: Party.PartyId,
  /** How much to order, in their unit: at least what is wanted, their minimum, and a multiple of theirs. */
  quantity: Quantity.Quantity,
  /** What one of their unit costs. */
  unitPrice: Price,
  /** What all of it costs, exactly: round it to the currency's digits on the order. */
  total: Price,
  /** Whether the price is what was last paid, for want of one that holds on the day. */
  isLastPrice: Schema.Boolean,
  /** The day it would arrive, when they say how long an order takes. */
  expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
});

/** What a supplier would sell, and for how much. */
export type Offer = typeof Offer.Type;

/** How the product is counted when it is this supplier's. */
export const packagingOf = (
  { unit, contents }: Pick<SupplierProduct, "unit" | "contents">,
  { baseUnit, packs }: Unit.Packaging,
): Unit.Packaging => ({
  baseUnit,
  packs: [...Arr.map(Option.toArray(contents), (factor) => ({ unit, factor })), ...packs],
});

/** The least that is at least `amount`, the minimum, and a multiple. */
const orderable = (
  amount: BigDecimal.BigDecimal,
  { minimumQuantity, multiple }: Pick<SupplierProduct, "minimumQuantity" | "multiple">,
): BigDecimal.BigDecimal => {
  const least = BigDecimal.max(
    amount,
    Option.getOrElse(minimumQuantity, () => Decimal.zero),
  );
  const whole = new Rounding.RoundingPolicy({ mode: "ceil", scale: 0 });
  return Option.match(
    Option.flatMap(multiple, (step) =>
      Option.map(Decimal.divide(least, step, whole), (steps) => BigDecimal.multiply(steps, step)),
    ),
    { onNone: () => least, onSome: (total) => total },
  );
};

/** The least to order for a price. */
const leastOf = ({ minimumQuantity }: SupplierPrice) => minimumQuantity ?? Decimal.zero;

/** What the supplier charges on a day for so much, in a currency: the price for the most ordered that this is enough for. */
const priceOn = (
  { prices, lastPrice }: Pick<SupplierProduct, "prices" | "lastPrice">,
  amount: BigDecimal.BigDecimal,
  currency: Currency.CurrencyCode,
  on: CalendarDate.CalendarDate,
) => {
  const holding = Arr.filter(
    prices,
    (each) =>
      each.price.currency === currency &&
      Validity.isWithin(each.validity, on) &&
      BigDecimal.isLessThanOrEqualTo(leastOf(each), amount),
  );
  return Option.orElse(
    Option.map(Arr.last(Arr.sort(holding, O.mapInput(BigDecimal.Order, leastOf))), ({ price }) => ({
      price,
      isLastPrice: false,
    })),
    () =>
      Option.map(
        Option.filter(lastPrice, ({ price }) => price.currency === currency),
        ({ price }) => ({ price, isLastPrice: true }),
      ),
  );
};

/**
 * What a supplier would sell to meet a request; `None` when they have no
 * price in its currency. A quantity that does not convert to their unit is
 * `catalogue.undefined-conversion`.
 *
 * @example
 * ```ts
 * import { BigDecimal, DateTime, Option, Result } from "effect";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as Product from "@thomasfosterau/effect-biz-catalogue/Product";
 * import * as SupplierProduct from "@thomasfosterau/effect-biz-catalogue/SupplierProduct";
 * import * as Unit from "@thomasfosterau/effect-biz-catalogue/Unit";
 *
 * const aud = Currency.make("AUD");
 * const unit = (code: string) => Quantity.UnitCode.make(code);
 * const variantId = Product.VariantId.make("0190a6e4-1c2d-7abc-8def-000000000003");
 *
 * // Boxes of 12, at least 2 of them, at 30.00 each.
 * const terms = new SupplierProduct.SupplierProduct({
 *   id: SupplierProduct.SupplierProductId.make("0190a6e4-1c2d-7abc-8def-000000000001"),
 *   supplierId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-000000000002"),
 *   productId: Product.ProductId.make("0190a6e4-1c2d-7abc-8def-000000000004"),
 *   variantId,
 *   supplierSku: Option.none(),
 *   description: Option.none(),
 *   unit: unit("XBX"),
 *   contents: Option.some(Decimal.make("12")),
 *   minimumQuantity: Option.some(Decimal.make("2")),
 *   multiple: Option.none(),
 *   leadTimeDays: Option.some(5),
 *   prices: [{ price: Money.make(Decimal.make("30"), aud), validity: {} }],
 *   lastPrice: Option.none(),
 *   isPreferred: true,
 *   priority: 0,
 *   audit: new Audit.AuditFields({
 *     createdAt: DateTime.makeUnsafe(0),
 *     createdBy: "example",
 *     updatedAt: DateTime.makeUnsafe(0),
 *     updatedBy: "example",
 *     version: 1,
 *     archivedAt: Option.none(),
 *   }),
 * });
 *
 * const offer = SupplierProduct.offerOf(terms, { baseUnit: unit("EA"), packs: [] }, Unit.unitsOf([]), {
 *   variantId,
 *   quantity: new Quantity.Quantity({ amount: Decimal.make("30"), unit: unit("EA") }),
 *   currency: aud,
 *   on: CalendarDate.CalendarDate.make("2026-03-01"),
 * });
 * if (Result.isSuccess(offer) && Option.isSome(offer.success)) {
 *   const { quantity, total, expectedOn } = offer.success.value;
 *   console.log(BigDecimal.format(quantity.amount), BigDecimal.format(total.amount)); // "3" "90"
 *   console.log(expectedOn); // Some("2026-03-06")
 * }
 * ```
 */
export const offerOf = (
  terms: SupplierProduct,
  packaging: Unit.Packaging,
  units: Unit.Units,
  { quantity, currency, on }: OfferRequest,
): Result.Result<Option.Option<Offer>, BusinessRuleViolation> =>
  Result.map(
    Unit.convert(units, quantity, terms.unit, {
      packaging: packagingOf(terms, packaging),
      rounding: "ceil",
    }),
    (converted) => {
      const amount = orderable(converted.amount, terms);
      return Option.map(priceOn(terms, amount, currency, on), ({ price, isLastPrice }) => ({
        supplierProductId: terms.id,
        supplierId: terms.supplierId,
        quantity: new Quantity.Quantity({ amount, unit: terms.unit }),
        unitPrice: price,
        total: Money.multiply(price, amount),
        isLastPrice,
        expectedOn: Option.map(terms.leadTimeDays, (days) => CalendarDate.addDays(on, days)),
      }));
    },
  );
