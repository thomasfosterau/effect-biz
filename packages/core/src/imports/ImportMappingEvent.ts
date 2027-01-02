/**
 * The events a mapping's commands record, each at version 1. A payload
 * carries ids, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Importer from "./Importer.js";
import * as ImportMapping from "./ImportMapping.js";

/** What every event of a mapping carries. */
export const Payload = Schema.Struct({
  /** The mapping. */
  importMappingId: ImportMapping.ImportMappingId,
  /** The importer whose fields it maps. */
  importer: Importer.Name,
});

/** What every event of a mapping carries. */
export type Payload = typeof Payload.Type;

/** The payload of a mapping's events. */
export const payloadOf = ({
  id,
  importer,
}: Pick<ImportMapping.ImportMapping, "id" | "importer">): Payload => ({
  importMappingId: id,
  importer,
});

/**
 * A mapping was created.
 *
 * @example
 * ```ts
 * import * as ImportMappingEvent from "@thomasfosterau/effect-biz/imports/ImportMappingEvent";
 *
 * console.log(ImportMappingEvent.Created.type, ImportMappingEvent.Created.version); // "imports.mapping.created" 1
 * ```
 */
export const Created = DomainEvent.make("imports.mapping.created", Payload);

/** A mapping was updated. */
export const Updated = DomainEvent.make("imports.mapping.updated", Payload);

/** A mapping was archived. */
export const Archived = DomainEvent.make("imports.mapping.archived", Payload);

/** A mapping was restored. */
export const Restored = DomainEvent.make("imports.mapping.restored", Payload);

/** Every event of a mapping, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
