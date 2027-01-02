/**
 * The dimensions that one record gives a company's lines by default: those of
 * a product, a customer, an employee or a warehouse.
 *
 * They are kept here, by the record's kind and id, and not on the record, so
 * that any record of any module can have some.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as DimensionSet from "../DimensionSet.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity these are: what errors, events and policies name. */
export const ENTITY = "DimensionDefaults";

/** The id of a record's defaults. */
export const DefaultsId = Id.make("DimensionDefaultsId");

/** The id of a record's defaults. */
export type DefaultsId = typeof DefaultsId.Type;

/** The dimensions that one record gives a company's lines. */
export class Defaults extends Schema.Class<Defaults, { readonly brand: unique symbol }>(
  "@effect-biz/dimensions/Defaults/Defaults",
)({
  /** Their id. */
  id: DefaultsId,
  /** The company whose lines get them. */
  companyId: Tenancy.CompanyId,
  /** The record. */
  ...EntityRef.fields,
  /** What its lines get. */
  dimensions: DimensionSet.DimensionSet,
  /** Who changed them, when, and their version. */
  audit: Audit.AuditFields,
}) {}

/** What to give a record. */
export const SetInput = Schema.Struct({
  /** The record. */
  ...EntityRef.fields,
  /** All that its lines get, in place of what they got; empty for nothing. */
  dimensions: DimensionSet.DimensionSet,
});

/** What to give a record. */
export type SetInput = typeof SetInput.Type;
