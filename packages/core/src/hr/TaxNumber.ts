/**
 * Where an employee's tax number is: the scheme it belongs to, and the
 * reference that the host's `SecretStore` keeps it under. The number itself is
 * in no entity, event, error or log line.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as PersonalData from "../PersonalData.js";
import * as SecretStore from "../SecretStore.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";

/** The kind of entity a tax number is: what errors, events and policies name. */
export const ENTITY = "TaxNumber";

const Scheme = Schema.Trimmed.check(Schema.isNonEmpty());

/** Where a tax number is kept. */
export const Held = Schema.Struct({
  /** The scheme it belongs to, as `./Identifier` names it: `"AU.TFN"`. */
  scheme: Scheme,
  /** What the host's `SecretStore` keeps it under. */
  reference: SecretStore.SecretRef,
});

/** Where a tax number is kept. */
export type Held = typeof Held.Type;

/** An employee's tax number, but for the number. */
export class TaxNumber extends Schema.Class<TaxNumber, { readonly brand: unique symbol }>(
  "@effect-biz/hr/TaxNumber/TaxNumber",
)({
  /** The employee it is of: each has one at most. */
  id: Employee.EmployeeId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** Where the number is, until it is removed. */
  held: Schema.OptionFromNullOr(Held),
  /** Who gave and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** A tax number itself, which shows in no log line. */
export const Value = Schema.RedactedFromValue(
  Schema.NonEmptyString.check(Schema.isMaxLength(100)),
).pipe(PersonalData.annotate("tax-identifier"));
export type Value = typeof Value.Type;

/** A tax number to keep. */
export const SetInput = Schema.Struct({
  /** The scheme it belongs to, whose rules it is checked by: `"AU.TFN"`. */
  scheme: Scheme,
  /** The number. */
  value: Value,
});

/** A tax number to keep. */
export type SetInput = typeof SetInput.Type;
