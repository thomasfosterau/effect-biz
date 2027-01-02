/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Department from "../Department.js";
import * as Departments from "../Departments.js";
import * as Employee from "../Employee.js";
import * as Employees from "../Employees.js";
import * as PersonalRecords from "../PersonalRecords.js";
import * as Position from "../Position.js";
import * as Positions from "../Positions.js";
import * as TaxNumbers from "../TaxNumbers.js";

const { fields } = Employee.Employee;

/** What a list of employees may be filtered and sorted by. */
export const ListEmployees = Api.listRequest({
  filter: {
    companyId: fields.companyId,
    partyId: fields.partyId,
    number: fields.number,
    isOnLeave: fields.isOnLeave,
  },
  range: { startsOn: fields.startsOn },
  sort: ["number", "startsOn"],
});

/** A list of employees, with every condition a caller can write down. */
export const SearchEmployees = Schema.Struct({
  ...ListEmployees.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      departmentIds: Schema.optionalKey(Schema.Array(Department.DepartmentId)),
      positionIds: Schema.optionalKey(Schema.Array(Position.PositionId)),
      managerIds: Schema.optionalKey(Schema.Array(Employee.EmployeeId)),
      employedOn: Schema.optionalKey(CalendarDate.CalendarDate),
    }),
  ),
});

/** A list of employees, as asked for. */
export type SearchEmployees = typeof SearchEmployees.Type;

/** What a list of departments may be filtered and sorted by. */
export const ListDepartments = Api.listRequest({
  filter: {
    companyId: Department.Department.fields.companyId,
    code: Department.Department.fields.code,
    name: Department.Department.fields.name,
  },
  range: {},
  sort: ["code", "name"],
});

/** What a list of positions may be filtered and sorted by. */
export const ListPositions = Api.listRequest({
  filter: {
    companyId: Position.Position.fields.companyId,
    title: Position.Position.fields.title,
  },
  range: {},
  sort: ["title"],
});

/** Runs a call of the employee service as the caller. */
export const withEmployees = <A, E extends BizError.BizError, R>(
  call: (employees: Employees.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Employees.Employees.use(call));

/** Runs a call of the department service as the caller. */
export const withDepartments = <A, E extends BizError.BizError, R>(
  call: (departments: Departments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Departments.Departments.use(call));

/** Runs a call of the position service as the caller. */
export const withPositions = <A, E extends BizError.BizError, R>(
  call: (positions: Positions.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Positions.Positions.use(call));

/** Runs a call of the service of personal details as the caller. */
export const withPersonalRecords = <A, E extends BizError.BizError, R>(
  call: (records: PersonalRecords.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PersonalRecords.PersonalRecords.use(call));

/** Runs a call of the tax number service as the caller. */
export const withTaxNumbers = <A, E extends BizError.BizError, R>(
  call: (numbers: TaxNumbers.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(TaxNumbers.TaxNumbers.use(call));

/** Runs a list of employees. */
export const findEmployees = ({ query, page, holding }: SearchEmployees) =>
  withEmployees((employees) => employees.find({ ...query, ...holding }, page));

/** Runs a list of departments. */
export const findDepartments = ({ query, page }: typeof ListDepartments.Type) =>
  withDepartments((departments) => departments.find(query, page));

/** Runs a list of positions. */
export const findPositions = ({ query, page }: typeof ListPositions.Type) =>
  withPositions((positions) => positions.find(query, page));
