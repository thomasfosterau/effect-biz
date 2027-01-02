/**
 * The employee model: one person's employment by one company, and where it
 * puts them in the business.
 *
 * Who somebody is stays in their party. An employee says when they work for
 * the company, and under whom. Whether they do on some day follows from the
 * dates ({@link statusOn}), so nothing has to run on somebody's first day, or
 * on their last.
 *
 * See {@link statusOn} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Id from "../Id.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Department from "./Department.js";
import * as Position from "./Position.js";

/** The kind of entity an employee is: what errors, events and policies name. */
export const ENTITY = "Employee";

/** The kind of document that a company's `NumberSequence` numbers employees by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("hr.employee");

/** The id of an employee. */
export const EmployeeId = Id.make("EmployeeId");

/** The id of an employee. */
export type EmployeeId = typeof EmployeeId.Type;

/**
 * Where an employment stands on some day: not begun, under way, under way
 * while they are away for long, or over.
 */
export const Status = Schema.Literals(["pre-start", "active", "on-leave", "terminated"]);

/** Where an employment stands on some day. */
export type Status = typeof Status.Type;

const WorkLocation = Schema.Trimmed.check(Schema.isNonEmpty());

const Day = CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment"));

/** A person's employment by a company. */
export class Employee extends Schema.Class<Employee, { readonly brand: unique symbol }>(
  "@effect-biz/hr/Employee/Employee",
)({
  /** Its id. */
  id: EmployeeId,
  /** The company that employs them. */
  companyId: Tenancy.CompanyId,
  /** The person. */
  partyId: Party.PartyId,
  /** The number the company knows them by. */
  number: NumberSequence.DocumentNumber,
  /** Their first day. */
  startsOn: Day,
  /** Their last day, once it is known. */
  endsOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate).pipe(
    PersonalData.annotate("employment"),
  ),
  /** Whether they are away for long, such as on parental leave. */
  isOnLeave: Schema.Boolean.pipe(PersonalData.annotate("employment")),
  /** Where they work, as the company calls it: `"Sydney"`. */
  workLocation: Schema.OptionFromNullOr(WorkLocation),
  /** The department they work in. */
  departmentId: Schema.OptionFromNullOr(Department.DepartmentId),
  /** The position they hold. */
  positionId: Schema.OptionFromNullOr(Position.PositionId),
  /** Who they report to, where that is not who the chart says (`./Reporting`). */
  managerId: Schema.OptionFromNullOr(EmployeeId),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** When somebody works for a company. */
type Term = Pick<Employee, "startsOn" | "endsOn">;

/** Whether somebody works for the company on a day: on leave too, but not before they start. */
export const isEmployedOn = ({ startsOn, endsOn }: Term, day: CalendarDate.CalendarDate): boolean =>
  startsOn <= day && Option.match(endsOn, { onNone: () => true, onSome: (end) => day <= end });

/** Whether two employments have a day in common. */
export const overlaps = (one: Term, other: Term): boolean => {
  const isBy = (start: CalendarDate.CalendarDate, { endsOn }: Term) =>
    Option.match(endsOn, { onNone: () => true, onSome: (end) => start <= end });
  return isBy(one.startsOn, other) && isBy(other.startsOn, one);
};

/**
 * Where an employment stands on a day.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
 *
 * const day = (on: string) => CalendarDate.CalendarDate.make(on);
 * const term = {
 *   startsOn: day("2026-02-02"),
 *   endsOn: Option.some(day("2026-06-30")),
 *   isOnLeave: false,
 * };
 *
 * console.log(Employee.statusOn(term, day("2026-02-01"))); // "pre-start"
 * console.log(Employee.statusOn(term, day("2026-06-30"))); // "active"
 * console.log(Employee.statusOn(term, day("2026-07-01"))); // "terminated"
 * ```
 */
export const statusOn = (
  employee: Pick<Employee, "startsOn" | "endsOn" | "isOnLeave">,
  day: CalendarDate.CalendarDate,
): Status => {
  if (isEmployedOn(employee, day)) return employee.isOnLeave ? "on-leave" : "active";
  return day < employee.startsOn ? "pre-start" : "terminated";
};

/** Which employees to find: those that meet every condition given. Their names are their parties'. */
export interface EmployeeQuery extends Query.Query<Employee> {
  /** They work in any of these departments. */
  readonly departmentIds?: ReadonlyArray<Department.DepartmentId>;
  /** They hold any of these positions. */
  readonly positionIds?: ReadonlyArray<Position.PositionId>;
  /** Any of these was named as who they report to. `Employees.reportsOf` follows the chart too. */
  readonly managerIds?: ReadonlyArray<EmployeeId>;
  /** They work for the company on this day, on leave or not. */
  readonly employedOn?: CalendarDate.CalendarDate;
}

const placed = {
  /**
   * The department they work in, or `None`. The position's, when a position
   * is given and this is not.
   */
  departmentId: Schema.optionalKey(Employee.fields.departmentId),
  /** The position they hold, or `None`. */
  positionId: Schema.optionalKey(Employee.fields.positionId),
  /** Who they report to, or `None` for whoever the chart says. */
  managerId: Schema.optionalKey(Employee.fields.managerId),
};

/** What hiring somebody takes. */
export const HireInput = Schema.Struct({
  /** The person, who must be a stored party. */
  partyId: Party.PartyId,
  /** Their first day. */
  startsOn: Employee.fields.startsOn,
  /** Their number, where they have one already. The company's next unless given. */
  number: Schema.optionalKey(NumberSequence.DocumentNumber),
  /** Where they work. */
  workLocation: Schema.optionalKey(WorkLocation),
  ...placed,
});

/** What hiring somebody takes. */
export type HireInput = typeof HireInput.Type;

/** What to change of an employee; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Their first day. */
  startsOn: Schema.optionalKey(Employee.fields.startsOn),
  /** Whether they are away for long. */
  isOnLeave: Schema.optionalKey(Employee.fields.isOnLeave),
  /** Where they work, or `None`. */
  workLocation: Schema.optionalKey(Employee.fields.workLocation),
});

/** What to change of an employee. */
export type UpdateInput = typeof UpdateInput.Type;

/** Where to put an employee in the business; what is left out stays. */
export const AssignInput = Schema.Struct(placed);

/** Where to put an employee in the business. */
export type AssignInput = typeof AssignInput.Type;

/** How somebody came to leave. What is owed for it is for payroll to say. */
export const DepartureKind = Schema.Literals([
  "resignation",
  "redundancy",
  "dismissal",
  "end-of-contract",
  "retirement",
  "death",
  "other",
]);

/** How somebody came to leave. */
export type DepartureKind = typeof DepartureKind.Type;

/**
 * Why an employment ended. It is no field of the {@link Employee}, which many
 * may read: `Employees.finalPay` gives it, under a permission of its own.
 */
export const Departure = Schema.Struct({
  /** How they came to leave. */
  kind: DepartureKind,
  /** What was said about it. */
  reason: Schema.OptionFromNullOr(Schema.Trimmed.check(Schema.isNonEmpty())),
});

/** Why an employment ended. */
export type Departure = typeof Departure.Type;

/** How an employment ends. */
export const TerminateInput = Schema.Struct({
  /** Their last day, which may be to come. */
  endsOn: CalendarDate.CalendarDate.pipe(PersonalData.annotate("employment")),
  /** Why it ends. What was given before stays unless this is given. */
  departure: Schema.optionalKey(
    Schema.Struct({
      kind: Departure.fields.kind,
      reason: Schema.optionalKey(Departure.fields.reason),
    }).pipe(PersonalData.annotate("employment")),
  ),
});

/** How an employment ends. */
export type TerminateInput = typeof TerminateInput.Type;
