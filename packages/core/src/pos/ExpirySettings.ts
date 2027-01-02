/**
 * How long a company's gift cards and store credit last. The law on it
 * differs by country, so neither expires until the company says so.
 *
 * See {@link unset} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";

/** The entity kind of a company's settings in events, errors and policies. */
export const ENTITY = "StoredValueExpiry";

/** The id of a company's settings. */
export const ExpirySettingsId = Id.make("StoredValueExpiryId");

/** The id of a company's settings. */
export type ExpirySettingsId = typeof ExpirySettingsId.Type;

/** A number of months to last, or `None` to last for ever. */
export const Months = Schema.OptionFromNullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1200 })),
);

/** A number of months to last, or `None` to last for ever. */
export type Months = typeof Months.Type;

const months = {
  /** How long a gift card lasts from when money was last put on it. */
  giftCardMonths: Months,
  /** How long store credit does. */
  storeCreditMonths: Months,
};

/** How long a company's gift cards and store credit last. */
export class ExpirySettings extends Schema.Class<ExpirySettings, { readonly brand: unique symbol }>(
  "@effect-biz/pos/ExpirySettings/ExpirySettings",
)({
  /** Its id. */
  id: ExpirySettingsId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  ...months,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a company that has set nothing has: cards and credit that never expire.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as ExpirySettings from "@thomasfosterau/effect-biz/pos/ExpirySettings";
 *
 * console.log(Option.isNone(ExpirySettings.unset.giftCardMonths)); // true
 * ```
 */
export const unset: Pick<ExpirySettings, keyof typeof months> = {
  giftCardMonths: Option.none(),
  storeCreditMonths: Option.none(),
};

/** What to set; what is left out stays as it is. */
export const ConfigureInput = Schema.Struct({
  giftCardMonths: Schema.optionalKey(Months),
  storeCreditMonths: Schema.optionalKey(Months),
});

/** What to set. */
export type ConfigureInput = typeof ConfigureInput.Type;
