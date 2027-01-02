/** The tables of hr, declared once. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Checklist from "@thomasfosterau/effect-biz/hr/Checklist";
import * as ChecklistTemplate from "@thomasfosterau/effect-biz/hr/ChecklistTemplate";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import * as LeaveRequest from "@thomasfosterau/effect-biz/hr/LeaveRequest";
import * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as PersonalRecord from "@thomasfosterau/effect-biz/hr/PersonalRecord";
import * as Position from "@thomasfosterau/effect-biz/hr/Position";
import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as TaxNumber from "@thomasfosterau/effect-biz/hr/TaxNumber";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull } from "@thomasfosterau/effect-orm/Expr";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as OrmColumn from "@thomasfosterau/effect-orm/Column";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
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

/** The id of a departure. */
export const DepartureId = Id.make("DepartureId");

/** Why an employment ended. It is archived when the employment goes on after all. */
export class DepartureRow extends Schema.Class<DepartureRow, { readonly brand: unique symbol }>(
  "@effect-biz/orm/hr/internal/tables/DepartureRow",
)({
  id: DepartureId,
  employeeId: Employee.EmployeeId,
  ...Employee.Departure.fields,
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

const declareDepartures = (declare: Tables.Declare) => {
  const departures = declare.entity("hr_departures", DepartureId, {
    employeeId: declare.id(Employee.EmployeeId),
    kind: declare.text(Employee.DepartureKind),
    reason: declare.text(Schema.String).nullable(),
  });
  return { departures, indexes: declare.findIndexes(departures, { employeeId: "id" }) };
};

const declareChecklists = (declare: Tables.Declare) => {
  const { fields } = ChecklistTemplate.ChecklistTemplate;
  const templates = declare.entity(
    "hr_checklist_templates",
    ChecklistTemplate.ChecklistTemplateId,
    {
      companyId: declare.id(Tenancy.CompanyId),
      kind: declare.text(ChecklistTemplate.Kind),
      name: declare.text(fields.name),
      departmentId: declare.id(Department.DepartmentId).nullable(),
      positionId: declare.id(Position.PositionId).nullable(),
      tasks: declare.json(fields.tasks),
    },
  );
  const checklists = declare.entity("hr_checklists", Checklist.ChecklistId, {
    companyId: declare.id(Tenancy.CompanyId),
    employeeId: declare.id(Employee.EmployeeId),
    templateId: declare.id(ChecklistTemplate.ChecklistTemplateId),
    kind: declare.text(ChecklistTemplate.Kind),
    name: declare.text(fields.name),
    basisOn: declare.text(CalendarDate.CalendarDate),
    tasks: declare.json(Checklist.Checklist.fields.tasks),
    isCancelled: declare.boolean(),
    nextDueOn: declare.text(CalendarDate.CalendarDate).nullable(),
  });
  return {
    checklistTemplates: templates,
    checklists,
    checklistIndexes: [
      ...declare.findIndexes(templates, { name: "text" }),
      ...declare.findIndexes(checklists, { employeeId: "id" }),
      declare.index(checklists, "next_due_on_idx", [checklists.tenantId, checklists.nextDueOn], {
        where: isNotNull(checklists.nextDueOn),
      }),
    ],
  };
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

/** An amount of leave as a whole number of its smallest part, which every dialect adds up exactly. */
const LeaveAmount = Schema.Union([Schema.String, Schema.BigInt, Schema.Int]).pipe(
  Schema.decodeTo(
    Schema.toType(LeaveEntry.Amount),
    SchemaTransformation.transform({
      decode: (stored) => BigDecimal.make(BigInt(stored), LeaveEntry.scale),
      encode: (amount) => BigDecimal.scale(amount, LeaveEntry.scale).value.toString(),
    }),
  ),
);

const declareLeave = (declare: Tables.Declare) => {
  const { fields } = LeaveType.LeaveType;
  const leaveTypes = declare.entity("hr_leave_types", LeaveType.LeaveTypeId, {
    companyId: declare.id(Tenancy.CompanyId),
    code: declare.text(LeaveType.Code),
    name: declare.text(fields.name),
    unit: declare.text(LeaveType.Unit),
    rule: declare.text(LeaveType.RuleName).named("accrual_rule").nullable(),
    isPaid: declare.boolean(),
    countsAsService: declare.boolean(),
    countsForRetirement: declare.boolean(),
    isPaidOut: declare.boolean(),
    whenShort: declare.text(LeaveType.WhenShort),
  });
  const leaveEntries = declare.entity("hr_leave_entries", LeaveEntry.LeaveEntryId, {
    companyId: declare.id(Tenancy.CompanyId),
    employeeId: declare.id(Employee.EmployeeId),
    leaveTypeId: declare.id(LeaveType.LeaveTypeId),
    kind: declare.text(LeaveEntry.Kind),
    on: declare.text(CalendarDate.CalendarDate).named("counts_from"),
    amount: OrmColumn.custom("bigint", LeaveAmount, { readAs: "text" }),
    accruedFrom: declare.text(CalendarDate.CalendarDate).nullable(),
    accruedTo: declare.text(CalendarDate.CalendarDate).nullable(),
    reverses: declare.id(LeaveEntry.LeaveEntryId).nullable(),
    source: declare.json(EntityRef.EntityRef).nullable(),
    note: declare.text(Schema.String).nullable(),
  });
  return {
    leaveTypes,
    leaveEntries,
    leaveIndexes: [
      ...declare.findIndexes(leaveTypes, { name: "text" }),
      declare.index(
        leaveTypes,
        "code_key",
        [leaveTypes.tenantId, leaveTypes.companyId, lower(leaveTypes.code)],
        { unique: true },
      ),
      ...declare.findIndexes(leaveEntries, { on: "text" }),
      declare.index(leaveEntries, "account_idx", [
        leaveEntries.tenantId,
        leaveEntries.employeeId,
        leaveEntries.leaveTypeId,
        leaveEntries.on,
      ]),
      declare.index(leaveEntries, "company_idx", [
        leaveEntries.tenantId,
        leaveEntries.companyId,
        leaveEntries.on,
      ]),
      declare.index(leaveEntries, "reverses_key", [leaveEntries.tenantId, leaveEntries.reverses], {
        unique: true,
        where: isNotNull(leaveEntries.reverses),
      }),
    ],
  };
};

const declareLeaveRequests = (declare: Tables.Declare) => {
  const { fields } = LeaveRequest.LeaveRequest;
  const leaveRequests = declare.entity("hr_leave_requests", LeaveRequest.LeaveRequestId, {
    companyId: declare.id(Tenancy.CompanyId),
    employeeId: declare.id(Employee.EmployeeId),
    leaveTypeId: declare.id(LeaveType.LeaveTypeId),
    from: declare.text(CalendarDate.CalendarDate).named("first_day"),
    to: declare.text(CalendarDate.CalendarDate).named("last_day"),
    partDays: declare.json(fields.partDays),
    days: declare.json(fields.days),
    note: declare.text(Schema.String).nullable(),
    status: declare.text(LeaveRequest.Status),
    shortBy: OrmColumn.custom("bigint", LeaveAmount, { readAs: "text" }).nullable(),
    submission: declare.json(LeaveRequest.Submission).nullable(),
    approved: declare.json(LeaveRequest.Mark).nullable(),
    rejected: declare.json(LeaveRequest.Mark).nullable(),
    taken: declare.json(LeaveRequest.Taken).nullable(),
    cancelled: declare.json(LeaveRequest.Mark).nullable(),
  });
  return {
    leaveRequests,
    leaveRequestIndexes: [
      ...declare.findIndexes(leaveRequests, { from: "text" }),
      declare.index(leaveRequests, "employee_idx", [
        leaveRequests.tenantId,
        leaveRequests.employeeId,
        leaveRequests.to,
      ]),
      declare.index(leaveRequests, "calendar_idx", [
        leaveRequests.tenantId,
        leaveRequests.companyId,
        leaveRequests.to,
      ]),
    ],
  };
};

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const parts = {
    departments: declareDepartments(declare),
    positions: declarePositions(declare),
    employees: declareEmployees(declare),
  };
  const contracts = declareContracts(declare);
  const departures = declareDepartures(declare);
  return {
    ...parts.departments,
    ...parts.positions,
    ...parts.employees,
    ...declarePersonal(declare),
    charts: declare.entity("hr_charts", Tenancy.TenantId, {}),
    indexes: [...parts.departments.indexes, ...parts.positions.indexes, ...parts.employees.indexes],
    contracts: contracts.contracts,
    contractIndexes: contracts.indexes,
    departures: departures.departures,
    departureIndexes: departures.indexes,
    ...declareChecklists(declare),
    ...declareLeave(declare),
    ...declareLeaveRequests(declare),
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

/** What the third version declares, which never changes. */
const third = Effect.zipWith(second, tables, (before, { personalRecords, taxNumbers }) => [
  ...before,
  personalRecords,
  taxNumbers,
]);

/** What the fourth version declares, which never changes. */
const fourth = Effect.zipWith(
  third,
  tables,
  (before, { departures, departureIndexes, checklistTemplates, checklists, checklistIndexes }) => [
    ...before,
    departures,
    ...departureIndexes,
    checklistTemplates,
    checklists,
    ...checklistIndexes,
  ],
);

/** What the fifth version declares, which never changes. */
const fifth = Effect.zipWith(
  fourth,
  tables,
  (before, { leaveTypes, leaveEntries, leaveIndexes }) => [
    ...before,
    leaveTypes,
    leaveEntries,
    ...leaveIndexes,
  ],
);

/** The migrations that make them. */
export const module = Migrations.make({
  name: "hr",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_hr", declared: first },
    { id: "0002_create_hr_contracts", declared: second },
    { id: "0003_create_hr_personal_records", declared: third },
    { id: "0004_create_hr_checklists", declared: fourth },
    {
      id: "0005_create_hr_leave",
      declared: fifth,
    },
    {
      id: "0006_create_hr_leave_requests",
      declared: Effect.zipWith(fifth, tables, (before, { leaveRequests, leaveRequestIndexes }) => [
        ...before,
        leaveRequests,
        ...leaveRequestIndexes,
      ]),
    },
  ],
});
