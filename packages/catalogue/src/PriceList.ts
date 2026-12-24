/**
 * What a price list is: prices in one currency, for the customers it names,
 * on the days it holds. Its prices are its items (`./PriceListItem`); where it
 * has none, those of the list it is based on, adjusted.
 *
 * See {@link Adjustment} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audience from "./Audience.js";
import * as Validity from "./Validity.js";

/** The kind of entity a price list is: what errors, events and policies name. */
export const ENTITY = "PriceList";

/** A price list's id. */
export const PriceListId = Id.make("PriceListId");

/** A price list's id. */
export type PriceListId = typeof PriceListId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Which of several is looked at first: the lowest. */
const Priority = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const allOff = BigDecimal.fromBigInt(-100n);

/**
 * How much more than a price another is, in percent: below zero for less, and
 * never less than -100.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as PriceList from "@thomasfosterau/effect-biz-catalogue/PriceList";
 *
 * const isAdjustment = (value: string) =>
 *   Schema.decodeUnknownExit(PriceList.Adjustment)({ value })._tag === "Success";
 * console.log(isAdjustment("-30"), isAdjustment("-130")); // true false
 * ```
 */
export const Adjustment = Percentage.Percentage.check(
  Schema.makeFilter(
    ({ value }: Percentage.Percentage) => BigDecimal.isGreaterThanOrEqualTo(value, allOff),
    {
      identifier: "Adjustment",
      title: "Adjustment",
      description: "A percentage of -100 or more",
      expected: "a percentage of -100 or more",
    },
  ),
);

/** The list another is based on. */
export const Base = Schema.Struct({
  /** The list. */
  priceListId: PriceListId,
  /** How much more its prices are here: `-30` for 30% less. */
  adjustment: Adjustment,
});

/** The list another is based on. */
export type Base = typeof Base.Type;

/** Prices in one currency, for some customers and days. */
export class PriceList extends Schema.Class<PriceList, { readonly brand: unique symbol }>(
  "@effect-biz-catalogue/PriceList/PriceList",
)({
  /** Its id. */
  id: PriceListId,
  /** The company whose prices they are. */
  companyId: Tenancy.CompanyId,
  /** What it is called. */
  name: Text,
  /** The currency of its prices. */
  currency: Currency.CurrencyCode,
  /** Whether its prices include tax. */
  isTaxInclusive: Schema.Boolean,
  /** The days it holds. */
  validity: Validity.Validity,
  /** Whom it is for. */
  audience: Audience.Audience,
  /** Which of two lists as particular to the customer is looked at first: the lowest. */
  priority: Priority,
  /** The list whose prices it takes where it has none. */
  base: Schema.OptionFromNullOr(Base),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What creating a price list takes, for the current company. */
export const CreateInput = Schema.Struct({
  /** What it is called. */
  name: Text,
  /** The currency of its prices. */
  currency: Currency.CurrencyCode,
  /** Whether its prices include tax. */
  isTaxInclusive: Schema.Boolean,
  /** The days it holds: every day by default. */
  validity: Schema.optionalKey(Validity.Validity),
  /** Whom it is for: everyone by default. */
  audience: Schema.optionalKey(Audience.AudienceInput),
  /** Which is looked at first: 0 by default. */
  priority: Schema.optionalKey(Priority),
  /** The list whose prices it takes where it has none. */
  base: Schema.optionalKey(Base),
});

/** What creating a price list takes. */
export type CreateInput = typeof CreateInput.Type;

/** What updating a price list takes. What is left out stays; `None` clears. Its currency and tax never change: its prices are in them. */
export const UpdateInput = Schema.Struct({
  /** What it is called. */
  name: Schema.optionalKey(Text),
  /** The days it holds. */
  validity: Schema.optionalKey(Validity.Validity),
  /** Whom it is for, in place of whom it was. */
  audience: Schema.optionalKey(Audience.AudienceInput),
  /** Which is looked at first. */
  priority: Schema.optionalKey(Priority),
  /** The list whose prices it takes where it has none. */
  base: Schema.optionalKey(Schema.OptionFromNullOr(Base)),
});

/** What updating a price list takes. */
export type UpdateInput = typeof UpdateInput.Type;
