/**
 * The events a template's commands record, each at version 1. A payload
 * carries the template's id, and never its name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as ChecklistTemplate from "./ChecklistTemplate.js";

/** What every event of a template carries. */
export const Payload = Schema.Struct({
  /** The template. */
  templateId: ChecklistTemplate.ChecklistTemplateId,
  /** Whether it is for those who start or those who leave. */
  kind: ChecklistTemplate.Kind,
});

/** What every event of a template carries. */
export type Payload = typeof Payload.Type;

/** The payload of a template's events. */
export const payloadOf = ({
  id,
  kind,
}: Pick<ChecklistTemplate.ChecklistTemplate, "id" | "kind">): Payload => ({
  templateId: id,
  kind,
});

/**
 * A template was created.
 *
 * @example
 * ```ts
 * import * as ChecklistTemplateEvent from "@thomasfosterau/effect-biz/hr/ChecklistTemplateEvent";
 *
 * const { Created } = ChecklistTemplateEvent;
 * console.log(Created.type, Created.version); // "hr.checklist-template.created" 1
 * ```
 */
export const Created = DomainEvent.make("hr.checklist-template.created", Payload);

/** A template was changed. Checklists started from it before are as they were. */
export const Updated = DomainEvent.make("hr.checklist-template.updated", Payload);

/** A template was archived, and no checklist is started from it. */
export const Archived = DomainEvent.make("hr.checklist-template.archived", Payload);

/** A template was restored. */
export const Restored = DomainEvent.make("hr.checklist-template.restored", Payload);

/** Every event of a template, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
