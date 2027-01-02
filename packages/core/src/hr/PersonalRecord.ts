/**
 * What a company has to know of an employee as a person, and few people may
 * see: when they were born, and whom to call in an emergency.
 *
 * It is kept apart from the employee, under a permission of its own
 * (`./PersonalRecords`), so that whoever may list employees sees none of it.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as PersonalData from "../PersonalData.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";

/** The kind of entity a personal record is: what errors, events and policies name. */
export const ENTITY = "PersonalRecord";

const Text = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)).pipe(
  PersonalData.annotate("contact"),
);

/** Somebody to call in an emergency. */
export const EmergencyContact = Schema.Struct({
  /** Their name. */
  name: Text,
  /** Who they are to the employee: `"Partner"`. */
  relationship: Schema.optionalKey(Text),
  /** Their telephone number, as it is to be dialled. */
  phone: Text,
  /** Their email address. */
  email: Schema.optionalKey(Text),
});

/** Somebody to call in an emergency. */
export type EmergencyContact = typeof EmergencyContact.Type;

const DateOfBirth = CalendarDate.CalendarDate.pipe(PersonalData.annotate("identity"));

const EmergencyContacts = Schema.Array(EmergencyContact).check(Schema.isMaxLength(10));

/** An employee's personal details. */
export class PersonalRecord extends Schema.Class<PersonalRecord, { readonly brand: unique symbol }>(
  "@effect-biz/hr/PersonalRecord/PersonalRecord",
)({
  /** The employee it is of: each has one at most. */
  id: Employee.EmployeeId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** When they were born. */
  dateOfBirth: Schema.OptionFromNullOr(DateOfBirth),
  /** Whom to call in an emergency, the first first. */
  emergencyContacts: EmergencyContacts,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What to set of an employee's personal details; what is left out stays. */
export const SetInput = Schema.Struct({
  /** When they were born, or `None` to forget it. */
  dateOfBirth: Schema.optionalKey(PersonalRecord.fields.dateOfBirth),
  /** Whom to call in an emergency, in place of everybody there. */
  emergencyContacts: Schema.optionalKey(EmergencyContacts),
});

/** What to set of an employee's personal details. */
export type SetInput = typeof SetInput.Type;
