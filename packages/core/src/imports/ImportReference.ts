/**
 * The cross-reference from what another system knew a record by to the
 * record here: what makes a second import change or skip a record that the
 * first one saved, and lets a later file name it by its old id.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Schema from "effect/Schema";
import * as Importer from "./Importer.js";

/** The kind of entity a cross-reference is: what errors and policies name. */
export const ENTITY = "ImportReference";

/** The id of a cross-reference. */
export const ImportReferenceId = Id.make("ImportReferenceId");

/** The id of a cross-reference. */
export type ImportReferenceId = typeof ImportReferenceId.Type;

/** The id of a company, or of a tenant: whose the record of a cross-reference is. */
export const ImportScopeId = Id.make("ImportScopeId");

/** The id of a company, or of a tenant. */
export type ImportScopeId = typeof ImportScopeId.Type;

/** The longest that what a source knows a record by may be. */
export const maxKeyLength = 300;

/**
 * The system that a file came from, as the host or its users name it:
 * `"xero"`. Its ids are told apart from any other's, so name two accounts
 * of one system differently.
 */
export const Source = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100));

/** The system that a file came from. */
export type Source = typeof Source.Type;

/** What a source knew a record of ours by. */
export class ImportReference extends Schema.Class<
  ImportReference,
  { readonly brand: unique symbol }
>("@effect-biz/imports/ImportReference/ImportReference")({
  /** Its id. */
  id: ImportReferenceId,
  /** The company whose record it is, or the tenant where the record is shared by all of them. */
  scopeId: ImportScopeId,
  /** The importer that saved the record. */
  importer: Importer.Name,
  /** The system it came from. */
  source: Source,
  /** What that system knew it by. More than one field is a JSON list of them. */
  key: Schema.NonEmptyString.check(Schema.isMaxLength(maxKeyLength)),
  /** The record: its kind and its id. */
  ...EntityRef.fields,
  /** Who imported it and last changed it by an import. */
  audit: Audit.AuditFields,
}) {}
