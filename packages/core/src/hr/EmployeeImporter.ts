/**
 * Brings a company's employees in from a file, with where each is in the
 * business and whom they report to.
 *
 * See {@link employees} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as BizError from "../BizError.js";
import * as Importer from "../imports/Importer.js";
import { refuseIf } from "../internal/service.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as PartyImporter from "../party/PartyImporter.js";
import * as Department from "./Department.js";
import * as DepartmentImporter from "./DepartmentImporter.js";
import * as Employee from "./Employee.js";
import * as Employees from "./Employees.js";
import * as Position from "./Position.js";
import * as PositionImporter from "./PositionImporter.js";

/** What {@link employees} is known by. */
export const NAME = "hr.employees";

/** Refuses a row that is of another person than the employee it was before. */
const checkPerson = Effect.fnUntraced(function* (
  { partyId }: Employee.Employee,
  person: Party.PartyId,
) {
  const isSame =
    partyId === person ||
    // The person may have been merged into another party.
    (yield* Parties.Parties.use((service) => service.get(person))).id === partyId;
  yield* refuseIf(
    !isSame,
    () =>
      new BizError.BusinessRuleViolation({
        code: "hr.employee-person-fixed",
        reason: "The employee with this number is another person",
      }),
  );
});

/**
 * The employees of the current company, each under their `number`. A row names
 * the `person`, by the id that they have in a file of `party.parties` from the
 * same source, and their first day, `startsOn`. It may have a `workLocation`,
 * a `department`'s code, a `position`'s code, and the number of the `manager`
 * they report to, who may come later in the file.
 *
 * A row that changed changes the employee, but not who they are. It takes
 * `employee:read`, `employee:update` and, where the file says where people
 * are, `employee:assign`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
 * import * as EmployeeImporter from "@thomasfosterau/effect-biz/hr/EmployeeImporter";
 * import * as PositionImporter from "@thomasfosterau/effect-biz/hr/PositionImporter";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 * import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
 *
 * // A host that has it has the importers of what it names too.
 * const importers = Importer.layer(
 *   Effect.all([
 *     PartyImporter.parties,
 *     DepartmentImporter.departments,
 *     PositionImporter.positions,
 *     EmployeeImporter.employees,
 *   ]),
 * );
 *
 * console.log(Layer.isLayer(importers)); // true
 * ```
 */
export const employees: Effect.Effect<
  Importer.Importer,
  never,
  Employees.Employees | Parties.Parties
> = Importer.make({
  name: NAME,
  entity: Employee.ENTITY,
  id: Employee.EmployeeId,
  scope: "company",
  row: Schema.Struct({
    number: NumberSequence.DocumentNumber,
    person: Schema.NonEmptyString,
    startsOn: Employee.Employee.fields.startsOn,
    workLocation: Employee.HireInput.fields.workLocation,
    department: Schema.optionalKey(Schema.NonEmptyString),
    position: Schema.optionalKey(Schema.NonEmptyString),
    manager: Schema.optionalKey(Schema.NonEmptyString),
  }),
  key: ["number"],
  unique: ["number"],
  references: Schema.Struct({
    person: Importer.requiredReference(PartyImporter.NAME, Party.PartyId),
    department: Importer.reference(DepartmentImporter.NAME, Department.DepartmentId),
    position: Importer.reference(PositionImporter.NAME, Position.PositionId),
    manager: Importer.reference(NAME, Employee.EmployeeId),
  }),
  create: Effect.fnUntraced(function* (row, ids) {
    const service = yield* Employees.Employees;
    const { id } = yield* service.hire({
      partyId: ids.person,
      number: row.number,
      startsOn: row.startsOn,
      ...(row.workLocation !== undefined && { workLocation: row.workLocation }),
      // Left out, the department is the position's.
      ...(Option.isSome(ids.department) && { departmentId: ids.department }),
      positionId: ids.position,
      managerId: ids.manager,
    });

    return id;
  }),
  ownCommits: "updates",
  update: Effect.fnUntraced(function* (id, row, ids, columns) {
    const service = yield* Employees.Employees;
    yield* checkPerson(yield* service.get(id), ids.person);
    yield* service.update(id, {
      startsOn: row.startsOn,
      ...(columns.has("workLocation") && {
        workLocation: Option.fromUndefinedOr(row.workLocation),
      }),
    });
    const hasPlace = Array.some(["department", "position", "manager"] as const, columns.has);
    if (!hasPlace) return;
    yield* service.assign(id, {
      ...(columns.has("department") &&
        (Option.isSome(ids.department) || Option.isNone(ids.position)) && {
          departmentId: ids.department,
        }),
      ...(columns.has("position") && { positionId: ids.position }),
      ...(columns.has("manager") && { managerId: ids.manager }),
    });
  }),
});
