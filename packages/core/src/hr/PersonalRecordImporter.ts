/**
 * Brings employees' personal details in from a file.
 *
 * See {@link personalRecords} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Importer from "../imports/Importer.js";
import * as PersonalData from "../PersonalData.js";
import * as Employee from "./Employee.js";
import * as EmployeeImporter from "./EmployeeImporter.js";
import * as PersonalRecord from "./PersonalRecord.js";
import * as PersonalRecords from "./PersonalRecords.js";

/** What {@link personalRecords} is known by. */
export const NAME = "hr.personal-records";

const { name, phone, relationship, email } = PersonalRecord.EmergencyContact.fields;

const Row = Schema.Struct({
  employee: Schema.NonEmptyString,
  dateOfBirth: Schema.optionalKey(
    CalendarDate.CalendarDate.pipe(PersonalData.annotate("identity")),
  ),
  contactName: Schema.optionalKey(name),
  contactPhone: Schema.optionalKey(phone),
  contactRelationship: relationship,
  contactEmail: email,
}).check(
  Schema.makeFilter(
    ({ contactName, contactPhone, contactRelationship, contactEmail }) => {
      const isNone = [contactName, contactPhone, contactRelationship, contactEmail].every(
        (cell) => cell === undefined,
      );
      if (isNone || (contactName !== undefined && contactPhone !== undefined)) return true;
      return {
        path: [contactName === undefined ? "contactName" : "contactPhone"],
        issue: "An emergency contact needs a name and a telephone number",
      };
    },
    {
      identifier: "ContactCells",
      title: "Emergency contact",
      description: "Nobody, or somebody with a name and a telephone number",
      expected: "a name and a telephone number",
    },
  ),
);

type Row = typeof Row.Type;

/** Whom a row says to call, if anybody. */
const contactOf = (row: Row): Option.Option<PersonalRecord.EmergencyContact> =>
  Option.map(
    Option.all({
      name: Option.fromUndefinedOr(row.contactName),
      phone: Option.fromUndefinedOr(row.contactPhone),
    }),
    (contact) => ({
      ...contact,
      ...(row.contactRelationship !== undefined && { relationship: row.contactRelationship }),
      ...(row.contactEmail !== undefined && { email: row.contactEmail }),
    }),
  );

/** Sets what a row says, and keeps the rest of what is there. */
const save = Effect.fnUntraced(function* (employee: Employee.EmployeeId, row: Row) {
  const service = yield* PersonalRecords.PersonalRecords;
  const stored = yield* service.get(employee);
  const contact = contactOf(row);
  yield* service.set(employee, {
    ...(row.dateOfBirth !== undefined && { dateOfBirth: Option.some(row.dateOfBirth) }),
    ...(Option.isSome(contact) && {
      emergencyContacts: [
        contact.value,
        ...Array.filter(
          Option.match(stored, {
            onNone: () => [],
            onSome: ({ emergencyContacts }) => emergencyContacts,
          }),
          (each) => each.name !== contact.value.name,
        ),
      ],
    }),
  });

  return employee;
});

/**
 * The personal details of the current company's employees, each under the
 * `employee`'s number: a `dateOfBirth`, and somebody to call in an emergency
 * by their `contactName` and `contactPhone`, with a `contactRelationship` and
 * a `contactEmail` where they are known.
 *
 * The contact is put before any others, in place of one of the same name. An
 * empty cell removes nothing. It takes `personal-record:read` and
 * `personal-record:set`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PersonalRecordImporter from "@thomasfosterau/effect-biz/hr/PersonalRecordImporter";
 *
 * // Give it to `Importer.layer`, beside `EmployeeImporter.employees` and what that names.
 * console.log(Effect.isEffect(PersonalRecordImporter.personalRecords)); // true
 * ```
 */
export const personalRecords: Effect.Effect<
  Importer.Importer,
  never,
  PersonalRecords.PersonalRecords
> = Importer.make({
  name: NAME,
  entity: PersonalRecord.ENTITY,
  id: Employee.EmployeeId,
  scope: "company",
  row: Row,
  key: ["employee"],
  references: Schema.Struct({
    employee: Importer.requiredReference(EmployeeImporter.NAME, Employee.EmployeeId),
  }),
  create: (row, { employee }) => save(employee, row),
  update: (id, row) => save(id, row),
});
