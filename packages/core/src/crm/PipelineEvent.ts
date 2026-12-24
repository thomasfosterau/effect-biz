/**
 * The events a pipeline's commands record, each at version 1.
 *
 * See {@link Updated} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Pipeline from "./Pipeline.js";

/** The payload of every event: which pipeline, and whose. */
const Named = Schema.Struct({
  pipelineId: Pipeline.PipelineId,
  companyId: Tenancy.CompanyId,
});

/** A pipeline was created. */
export const Created = DomainEvent.make("crm.pipeline.created", Named);

/**
 * A pipeline's name or stages changed.
 *
 * @example
 * ```ts
 * import * as PipelineEvent from "@thomasfosterau/effect-biz/crm/PipelineEvent";
 *
 * console.log(PipelineEvent.Updated.type); // "crm.pipeline.updated"
 * ```
 */
export const Updated = DomainEvent.make("crm.pipeline.updated", Named);

/** A pipeline was archived. */
export const Archived = DomainEvent.make("crm.pipeline.archived", Named);

/** An archived pipeline was restored. */
export const Restored = DomainEvent.make("crm.pipeline.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
