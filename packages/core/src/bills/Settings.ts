/**
 * How a company matches its suppliers' bills to what it ordered and received.
 *
 * See {@link unset} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as Matching from "./Matching.js";

/** The entity kind of a company's settings in events, errors and policies. */
export const ENTITY = "BillSettings";

/** The id of a company's settings. */
export const SettingsId = Id.make("BillSettingsId");

/** The id of a company's settings. */
export type SettingsId = typeof SettingsId.Type;

/** How a company matches bills. */
export class Settings extends Schema.Class<Settings, { readonly brand: unique symbol }>(
  "@effect-biz/bills/Settings/Settings",
)({
  /** Its id. */
  id: SettingsId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  /** How far off a bill may be and still be approved without anybody. */
  tolerances: Matching.Tolerances,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a company that has set nothing has: whatever is off waits for somebody.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as Settings from "@thomasfosterau/effect-biz/bills/Settings";
 *
 * console.log(BigDecimal.format(Settings.unset.tolerances.price.value)); // "0"
 * ```
 */
export const unset: Pick<Settings, "tolerances"> = { tolerances: Matching.none };

/** What to set; what is left out stays as it is. */
export const ConfigureInput = Schema.Struct({
  /** How much more than was received may be billed. */
  quantity: Schema.optionalKey(Matching.Tolerances.fields.quantity),
  /** How much more than was agreed one may cost, or the freight. */
  price: Schema.optionalKey(Matching.Tolerances.fields.price),
  /** What a line may cost beyond what was agreed, whatever share of it that is, in the base currency. */
  amount: Schema.optionalKey(Matching.Tolerances.fields.amount),
});

/** What to set. */
export type ConfigureInput = typeof ConfigureInput.Type;
