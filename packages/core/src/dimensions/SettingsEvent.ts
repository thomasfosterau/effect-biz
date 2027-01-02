/**
 * The event recorded of what a company asks of dimensions, at version 1. Its
 * payload carries ids.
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
 * A company changed what it asks of dimensions.
 *
 * @example
 * ```ts
 * import * as SettingsEvent from "@thomasfosterau/effect-biz/dimensions/SettingsEvent";
 *
 * console.log(SettingsEvent.Configured.type); // "dimensions.settings.configured"
 * ```
 */
export const Configured = DomainEvent.make(
  "dimensions.settings.configured",
  Schema.Struct({ settingsId: Settings.SettingsId, companyId: Tenancy.CompanyId }),
);

/** The event of a company's settings, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Configured]);
