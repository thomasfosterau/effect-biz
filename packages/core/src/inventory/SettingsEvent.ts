/**
 * The event recorded of a company's settings, at version 1. Its payload
 * carries ids.
 *
 * See {@link Configured} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";

/**
 * A company changed how it keeps its stock.
 *
 * @example
 * ```ts
 * import * as SettingsEvent from "@thomasfosterau/effect-biz/inventory/SettingsEvent";
 *
 * console.log(SettingsEvent.Configured.type); // "inventory.settings.configured"
 * ```
 */
export const Configured = DomainEvent.make(
  "inventory.settings.configured",
  Schema.Struct({ settingsId: Settings.SettingsId, companyId: Tenancy.CompanyId }),
);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Configured]);
