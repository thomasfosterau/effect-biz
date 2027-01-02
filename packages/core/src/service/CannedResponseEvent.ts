/**
 * The events a canned response's commands record, each at version 1. A
 * payload carries ids, never a name or a text.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as CannedResponse from "./CannedResponse.js";

/** What every event of a canned response carries. */
export const Payload = Schema.Struct({
  /** The canned response. */
  responseId: CannedResponse.CannedResponseId,
  /** The company whose staff give it. */
  companyId: Tenancy.CompanyId,
});

/** What every event of a canned response carries. */
export type Payload = typeof Payload.Type;

/** The payload of a canned response's events. */
export const payloadOf = ({
  id,
  companyId,
}: Pick<CannedResponse.CannedResponse, "id" | "companyId">): Payload => ({
  responseId: id,
  companyId,
});

/**
 * A canned response was created.
 *
 * @example
 * ```ts
 * import * as CannedResponseEvent from "@thomasfosterau/effect-biz/service/CannedResponseEvent";
 *
 * console.log(CannedResponseEvent.Created.type); // "service.canned-response.created"
 * ```
 */
export const Created = DomainEvent.make("service.canned-response.created", Payload);

/** A canned response's name, text, articles or queues changed. */
export const Updated = DomainEvent.make("service.canned-response.updated", Payload);

/** A canned response was archived. */
export const Archived = DomainEvent.make("service.canned-response.archived", Payload);

/** A canned response was restored. */
export const Restored = DomainEvent.make("service.canned-response.restored", Payload);

/** Every event of a canned response, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
