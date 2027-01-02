/**
 * The event of a company's response targets. What happens to one ticket's is
 * in `./TicketEvent`.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as ResponseTargets from "./ResponseTargets.js";

/**
 * A company's hours or targets were set.
 *
 * @example
 * ```ts
 * import * as TicketTargetsEvent from "@thomasfosterau/effect-biz/service/TicketTargetsEvent";
 *
 * console.log(TicketTargetsEvent.Configured.type); // "service.targets.configured"
 * ```
 */
export const Configured = DomainEvent.make(
  "service.targets.configured",
  Schema.Struct({ targetsId: ResponseTargets.TargetsId, companyId: Tenancy.CompanyId }),
);

/** The event of response targets, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Configured]);
