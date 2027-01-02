/**
 * The model of a kept mapping: which column of a file each field of an
 * importer is read from, under a name, to be used again.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Schema from "effect/Schema";
import * as Importer from "./Importer.js";

/** The kind of entity a mapping is: what errors, events and policies name. */
export const ENTITY = "ImportMapping";

/** The id of a mapping. */
export const ImportMappingId = Id.make("ImportMappingId");

/** The id of a mapping. */
export type ImportMappingId = typeof ImportMappingId.Type;

/** What people call a mapping: `"Employees from the old payroll"`. */
export const Name = Schema.Trimmed.check(Schema.isNonEmpty());

/** What people call a mapping. */
export type Name = typeof Name.Type;

/** The header of the column that each field is read from, by the field. */
export const Columns = Schema.Record(Schema.String, Schema.Trimmed.check(Schema.isNonEmpty()));

/** The header of the column that each field is read from, by the field. */
export type Columns = typeof Columns.Type;

/** A mapping of a tenant's. */
export class ImportMapping extends Schema.Class<ImportMapping, { readonly brand: unique symbol }>(
  "@effect-biz/imports/ImportMapping/ImportMapping",
)({
  /** Its id. */
  id: ImportMappingId,
  /** What people call it. */
  name: Name,
  /** The importer whose fields it maps, which never changes. */
  importer: Importer.Name,
  /** The header of the column that each field is read from. */
  columns: Columns,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new mapping is made of. */
export const CreateInput = Schema.Struct({
  /** What people call it. */
  name: Name,
  /** The importer whose fields it maps. */
  importer: Importer.Name,
  /** The header of the column that each field is read from. */
  columns: Columns,
});

/** What a new mapping is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a mapping; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** The header of the column that each field is read from, in place of all there were. */
  columns: Schema.optionalKey(Columns),
});

/** What to change of a mapping. */
export type UpdateInput = typeof UpdateInput.Type;
