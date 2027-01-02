/**
 * The event recorded of the dimensions that a record gives by default, at
 * version 1. Its payload carries ids.
 *
 * See {@link Changed} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as EntityRef from "../EntityRef.js";
import * as Tenancy from "../Tenancy.js";
import * as Defaults from "./Defaults.js";

/**
 * What a record gives a company's lines was changed.
 *
 * @example
 * ```ts
 * import * as DefaultsEvent from "@thomasfosterau/effect-biz/dimensions/DefaultsEvent";
 *
 * console.log(DefaultsEvent.Changed.type); // "dimensions.defaults.changed"
 * ```
 */
export const Changed = DomainEvent.make(
  "dimensions.defaults.changed",
  Schema.Struct({
    defaultsId: Defaults.DefaultsId,
    companyId: Tenancy.CompanyId,
    ...EntityRef.fields,
  }),
);

/** The event of records' defaults, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Changed]);
