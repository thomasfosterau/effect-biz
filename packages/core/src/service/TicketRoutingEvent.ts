/**
 * The event recorded of a company's routing rules, at version 1. Its payload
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
import * as RoutingRules from "./RoutingRules.js";

/**
 * A company changed which queues its new tickets go to.
 *
 * @example
 * ```ts
 * import * as TicketRoutingEvent from "@thomasfosterau/effect-biz/service/TicketRoutingEvent";
 *
 * console.log(TicketRoutingEvent.Configured.type); // "service.routing.configured"
 * ```
 */
export const Configured = DomainEvent.make(
  "service.routing.configured",
  Schema.Struct({ routingId: RoutingRules.RoutingId, companyId: Tenancy.CompanyId }),
);

/** The event of routing rules, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Configured]);
