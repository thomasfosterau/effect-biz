/** The tables of hr, declared once. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as PersonalRecord from "@thomasfosterau/effect-biz/hr/PersonalRecord";
import * as Position from "@thomasfosterau/effect-biz/hr/Position";
import * as TaxNumber from "@thomasfosterau/effect-biz/hr/TaxNumber";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/**
 * A tenant's chart as a whole, which holds nothing: its version is what the
 * commands that change the chart take turns by.
 */
export class ChartRow extends Schema.Class<ChartRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/hr/internal/tables/ChartRow",
)({
  id: Tenancy.TenantId,
  audit: Audit.AuditFields,
}) {}

const declareDepartments = (declare: Tables.Declare) => {
  const departments = declare.entity("hr_departments", Department.DepartmentId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(Department.Code),
    name: declare.text(Department.Department.fields.name),
    parentId: declare.id(Department.DepartmentId).nullable(),
    headId: declare.id(Employee.EmployeeId).nullable(),
  });
  return {
    departments,
    indexes: [
      ...declare.findIndexes(departments, { name: "text" }),
      declare.index(
        departments,
        "code_key",
        [departments.tenantId, departments.companyId, lower(departments.code)],
        { unique: true },
      ),
    ],
  };
};

const declarePositions = (declare: Tables.Declare) => {
  const positions = declare.entity("hr_positions", Position.PositionId, {
    companyId: declare.id(Tenancy.CompanyId),
    title: declare.text(Position.Position.fields.title),
    departmentId: declare.id(Department.DepartmentId).nullable(),
    reportsToId: declare.id(Position.PositionId).nullable(),
    budget: declare.decimal(),
  });
  return { positions, indexes: declare.findIndexes(positions, { title: "text" }) };
};

const declareEmployees = (declare: Tables.Declare) => {
  const employees = declare.entity("hr_employees", Employee.EmployeeId, {
    companyId: declare.id(Tenancy.CompanyId),
    partyId: declare.id(Party.PartyId),
    number: declare.text(NumberSequence.DocumentNumber).named("employee_number"),
    startsOn: declare.text(CalendarDate.CalendarDate),
    endsOn: declare.text(CalendarDate.CalendarDate).nullable(),
    isOnLeave: declare.boolean(),
    workLocation: declare.text(Schema.String).nullable(),
    departmentId: declare.id(Department.DepartmentId).nullable(),
    positionId: declare.id(Position.PositionId).nullable(),
    managerId: declare.id(Employee.EmployeeId).nullable(),
  });
  const placedBy = (
    suffix: string,
    column:
      | typeof employees.departmentId
      | typeof employees.positionId
      | typeof employees.managerId,
  ) => declare.index(employees, suffix, [employees.tenantId, column], { where: isNotNull(column) });
  return {
    employees,
    indexes: [
      ...declare.findIndexes(employees, { partyId: "id" }),
      declare.index(
        employees,
        "number_key",
        [employees.tenantId, employees.companyId, employees.number],
        { unique: true },
      ),
      placedBy("department_id_idx", employees.departmentId),
      placedBy("position_id_idx", employees.positionId),
      placedBy("manager_id_idx", employees.managerId),
    ],
  };
};

const declareContracts = (declare: Tables.Declare) => {
  const { fields } = EmploymentContract.EmploymentContract;
  const contracts = declare.entity("hr_contracts", EmploymentContract.EmploymentContractId, {
    companyId: declare.id(Tenancy.CompanyId),
    employeeId: declare.id(Employee.EmployeeId),
    startsOn: declare.text(CalendarDate.CalendarDate),
    endsOn: declare.text(CalendarDate.CalendarDate).nullable(),
    terms: declare.json(fields.terms),
    variations: declare.json(fields.variations),
  });
  return { contracts, indexes: declare.findIndexes(contracts, { employeeId: "id" }) };
};

const declarePersonal = (declare: Tables.Declare) => ({
  personalRecords: declare.entity("hr_personal_records", Employee.EmployeeId, {
    companyId: declare.id(Tenancy.CompanyId),
    dateOfBirth: declare.text(CalendarDate.CalendarDate).nullable(),
    emergencyContacts: declare.json(PersonalRecord.PersonalRecord.fields.emergencyContacts),
  }),
  taxNumbers: declare.entity("hr_tax_numbers", Employee.EmployeeId, {
    companyId: declare.id(Tenancy.CompanyId),
    held: declare.json(TaxNumber.Held).nullable(),
  }),
});

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const parts = {
    departments: declareDepartments(declare),
    positions: declarePositions(declare),
    employees: declareEmployees(declare),
  };
  const contracts = declareContracts(declare);
  return {
    ...parts.departments,
    ...parts.positions,
    ...parts.employees,
    ...declarePersonal(declare),
    charts: declare.entity("hr_charts", Tenancy.TenantId, {}),
    indexes: [...parts.departments.indexes, ...parts.positions.indexes, ...parts.employees.indexes],
    contracts: contracts.contracts,
    contractIndexes: contracts.indexes,
  };
});

/** What the first version declares, which never changes. */
const first = Effect.map(tables, ({ departments, positions, employees, charts, indexes }) => [
  departments,
  positions,
  employees,
  charts,
  ...indexes,
]);

/** What the second version declares, which never changes. */
const second = Effect.zipWith(first, tables, (before, { contracts, contractIndexes }) => [
  ...before,
  contracts,
  ...contractIndexes,
]);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "hr",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_hr", declared: first },
    { id: "0002_create_hr_contracts", declared: second },
    {
      id: "0003_create_hr_personal_records",
      declared: Effect.zipWith(second, tables, (before, { personalRecords, taxNumbers }) => [
        ...before,
        personalRecords,
        taxNumbers,
      ]),
    },
  ],
});
