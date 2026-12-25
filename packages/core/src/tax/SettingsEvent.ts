/**
 * The event recorded of a company's tax settings, at version 1. Its payload
 * carries ids.
 *
 * See {@link Configured} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";

/**
 * A company changed how it works out tax.
 *
 * @example
 * ```ts
 * import * as SettingsEvent from "@thomasfosterau/effect-biz/tax/SettingsEvent";
 *
 * console.log(SettingsEvent.Configured.type); // "tax.settings.configured"
 * ```
 */
export const Configured = DomainEvent.make(
  "tax.settings.configured",
  Schema.Struct({ settingsId: Settings.SettingsId, companyId: Tenancy.CompanyId }),
);

/** The event of tax settings, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Configured]);
