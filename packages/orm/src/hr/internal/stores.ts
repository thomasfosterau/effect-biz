/** The repositories of hr: they check no policy or rule and record no event. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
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
import * as TaxNumber from "@thomasfosterau/effect-biz/hr/TaxNumber";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq, lte, sql as expression } from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as BigDecimal from "effect/BigDecimal";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { keptById } from "../../internal/kept.js";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

/** What the module itself also asks of its employees. */
interface EmployeesQuery extends Employee.EmployeeQuery {
  /** They have not left by this day; they may be yet to start. */
  readonly notEndedOn?: CalendarDate.CalendarDate;
  /** They work for the company on any of these days. */
  readonly employedDuring?: EmploymentContract.Days;
}

/** What the module itself also asks of its departments. */
interface DepartmentsQuery extends Query.Query<Department.Department> {
  /** This is their code, whatever its case. */
  readonly named?: Department.Code;
  /** They are part of any of these. */
  readonly parentIds?: ReadonlyArray<Department.DepartmentId>;
}

/** What the module itself also asks of its positions. */
interface PositionsQuery extends Query.Query<Position.Position> {
  /** They are in any of these departments. */
  readonly departmentIds?: ReadonlyArray<Department.DepartmentId>;
  /** They report to any of these. */
  readonly reportsToIds?: ReadonlyArray<Position.PositionId>;
}

/** What the module itself also asks of its contracts. */
interface ContractsQuery extends EmploymentContract.ContractQuery {
  /** They cover any of these days. */
  readonly overlapping?: EmploymentContract.Days;
}

/** What the module itself also asks of its leave types. */
interface LeaveTypesQuery extends Query.Query<LeaveType.LeaveType> {
  /** This is their code, whatever its case. */
  readonly named?: LeaveType.Code;
}

/** What the module itself also asks of its leave entries. */
interface LeaveEntriesQuery extends LeaveEntry.LeaveEntryQuery {
  /** A rule made them for some of these days. */
  readonly accruedOver?: EmploymentContract.Days;
  /** They take this one back. */
  readonly reversing?: LeaveEntry.LeaveEntryId;
}

/** Whose leave to add up, and up to which day. */
interface LeaveUpTo {
  readonly companyId: Tenancy.CompanyId;
  readonly employeeId: Option.Option<Employee.EmployeeId>;
  readonly asOf: CalendarDate.CalendarDate;
}

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { sql, among } = yield* conditions;
  const departments = yield* Repository.make({
    table: tables.departments,
    entity: Entity.make(Department.ENTITY, Department.Department),
    filterable: { companyId: "id", code: "text", name: "text" },
    searchable: ["code", "name"],
  });
  const positions = yield* Repository.make({
    table: tables.positions,
    entity: Entity.make(Position.ENTITY, Position.Position),
    filterable: { companyId: "id", title: "text" },
    searchable: ["title"],
  });
  const employees = yield* Repository.make({
    table: tables.employees,
    entity: Entity.make(Employee.ENTITY, Employee.Employee),
    filterable: {
      companyId: "id",
      partyId: "id",
      number: "text",
      startsOn: "text",
      isOnLeave: "boolean",
    },
    searchable: ["number"],
  });
  const contracts = yield* Repository.make({
    table: tables.contracts,
    entity: Entity.make(EmploymentContract.ENTITY, EmploymentContract.EmploymentContract),
    filterable: { companyId: "id", employeeId: "id", startsOn: "text" },
  });
  const departures = yield* Repository.make({
    table: tables.departures,
    entity: Entity.make("Departure", Internal.DepartureRow),
    filterable: { employeeId: "id" },
  });
  const checklistTemplates = yield* Repository.make({
    table: tables.checklistTemplates,
    entity: Entity.make(ChecklistTemplate.ENTITY, ChecklistTemplate.ChecklistTemplate),
    filterable: { companyId: "id", kind: "text", name: "text" },
    searchable: ["name"],
  });
  const checklists = yield* Repository.make({
    table: tables.checklists,
    entity: Entity.make(Checklist.ENTITY, Checklist.Checklist),
    filterable: {
      companyId: "id",
      employeeId: "id",
      templateId: "id",
      kind: "text",
      basisOn: "text",
    },
  });
  const personalRecords = yield* Repository.make({
    table: tables.personalRecords,
    entity: Entity.make(PersonalRecord.ENTITY, PersonalRecord.PersonalRecord),
    filterable: {},
  });
  const taxNumbers = yield* Repository.make({
    table: tables.taxNumbers,
    entity: Entity.make(TaxNumber.ENTITY, TaxNumber.TaxNumber),
    filterable: {},
  });
  const leaveTypes = yield* Repository.make({
    table: tables.leaveTypes,
    entity: Entity.make(LeaveType.ENTITY, LeaveType.LeaveType),
    filterable: { companyId: "id", code: "text", name: "text" },
    searchable: ["code", "name"],
  });
  const leaveEntries = yield* Repository.make({
    table: tables.leaveEntries,
    entity: Entity.make(LeaveEntry.ENTITY, LeaveEntry.LeaveEntry),
    filterable: {
      companyId: "id",
      employeeId: "id",
      leaveTypeId: "id",
      kind: "text",
      on: "text",
    },
  });
  const leaveRequests = yield* Repository.make({
    table: tables.leaveRequests,
    entity: Entity.make(LeaveRequest.ENTITY, LeaveRequest.LeaveRequest),
    filterable: {
      companyId: "id",
      employeeId: "id",
      leaveTypeId: "id",
      status: "text",
      from: "text",
      to: "text",
    },
  });
  // The dialect is known by now, so it is one that effect-orm has.
  const db = yield* Effect.orDie(
    Client.make(Database.make("hr", { leaveEntries: tables.leaveEntries })),
  );
  const charts = keptById(
    "OrgChart",
    yield* Repository.make({
      table: tables.charts,
      entity: Entity.make("OrgChart", Internal.ChartRow),
      filterable: {},
    }),
  );

  const { endsOn, startsOn } = tables.employees;
  const notEnded = (day: CalendarDate.CalendarDate) =>
    sql`(${sql(endsOn.name)} IS NULL OR ${sql(endsOn.name)} >= ${day})`;
  /** They last for some of the days. Employees and contracts name their days alike. */
  const covering = ({ from, to }: EmploymentContract.Days) =>
    sql`(${sql(startsOn.name)} <= ${to} AND ${notEnded(from)})`;

  return {
    departments: {
      ...departments,
      find: (query: DepartmentsQuery, request: Page.Request = {}) =>
        departments.findWhere(query, request, [
          ...Option.toArray(
            Option.map(
              given(query.named),
              (code) => sql`lower(${sql(tables.departments.code.name)}) = lower(${code})`,
            ),
          ),
          ...when(given(query.parentIds), (ids) => among(tables.departments.parentId.name, ids)),
        ]),
    },
    positions: {
      ...positions,
      find: (query: PositionsQuery, request: Page.Request = {}) =>
        positions.findWhere(query, request, [
          ...when(given(query.departmentIds), (ids) =>
            among(tables.positions.departmentId.name, ids),
          ),
          ...when(given(query.reportsToIds), (ids) =>
            among(tables.positions.reportsToId.name, ids),
          ),
        ]),
    },
    employees: {
      ...employees,
      find: (query: EmployeesQuery, request: Page.Request = {}) =>
        employees.findWhere(query, request, [
          ...when(given(query.departmentIds), (ids) =>
            among(tables.employees.departmentId.name, ids),
          ),
          ...when(given(query.positionIds), (ids) => among(tables.employees.positionId.name, ids)),
          ...when(given(query.managerIds), (ids) => among(tables.employees.managerId.name, ids)),
          ...Option.toArray(
            Option.map(given(query.employedOn), (day) => covering({ from: day, to: day })),
          ),
          ...Option.toArray(Option.map(given(query.notEndedOn), notEnded)),
          ...Option.toArray(Option.map(given(query.employedDuring), covering)),
        ]),
    },
    departures,
    checklistTemplates,
    checklists: {
      ...checklists,
      find: (query: Checklist.ChecklistQuery, request: Page.Request = {}) => {
        const due = sql(tables.checklists.nextDueOn.name);
        return checklists.findWhere(query, request, [
          ...when(given(query.employeeIds), (ids) => among(tables.checklists.employeeId.name, ids)),
          ...Option.toArray(
            Option.map(given(query.isOpen), (isOpen) =>
              isOpen ? sql`${due} IS NOT NULL` : sql`${due} IS NULL`,
            ),
          ),
          ...Option.toArray(Option.map(given(query.overdueOn), (day) => sql`${due} < ${day}`)),
        ]);
      },
    },
    contracts: {
      ...contracts,
      find: (query: ContractsQuery, request: Page.Request = {}) =>
        contracts.findWhere(query, request, [
          ...when(given(query.employeeIds), (ids) => among(tables.contracts.employeeId.name, ids)),
          ...Option.toArray(
            Option.map(given(query.inForceOn), (day) => covering({ from: day, to: day })),
          ),
          ...Option.toArray(Option.map(given(query.overlapping), covering)),
        ]),
    },
    leaveTypes: {
      ...leaveTypes,
      find: (query: LeaveTypesQuery, request: Page.Request = {}) =>
        leaveTypes.findWhere(
          query,
          request,
          Option.toArray(
            Option.map(
              given(query.named),
              (code) => sql`lower(${sql(tables.leaveTypes.code.name)}) = lower(${code})`,
            ),
          ),
        ),
    },
    leaveEntries: {
      ...leaveEntries,
      find: (query: LeaveEntriesQuery, request: Page.Request = {}) => {
        const { employeeId, accruedFrom, accruedTo, reverses } = tables.leaveEntries;
        return leaveEntries.findWhere(query, request, [
          ...when(given(query.employeeIds), (ids) => among(employeeId.name, ids)),
          ...Option.toArray(
            Option.map(
              given(query.accruedOver),
              ({ from, to }) =>
                sql`(${sql(accruedFrom.name)} <= ${to} AND ${sql(accruedTo.name)} >= ${from})`,
            ),
          ),
          ...Option.toArray(Option.map(given(query.reversing), (id) => among(reverses.name, [id]))),
        ]);
      },
      /** What the entries of a company, or of one employee, come to at the end of a day, by employee and leave type. */
      totals: ({ companyId, employeeId, asOf }: LeaveUpTo) =>
        Effect.gen(function* () {
          const tenantId = yield* Tenancy.currentTenant;
          const { leaveEntries: table } = tables;
          const rows = yield* Statements.read(
            db
              .select({
                employeeId: table.employeeId,
                leaveTypeId: table.leaveTypeId,
                amount: Statements.sum(expression`${table.amount}`.as(Schema.BigInt)),
              })
              .from(table)
              .where(
                and(
                  eq(table.tenantId, tenantId),
                  eq(table.companyId, companyId),
                  lte(table.on, asOf),
                  ...Option.toArray(Option.map(employeeId, (id) => eq(table.employeeId, id))),
                ),
              )
              .groupBy(table.employeeId, table.leaveTypeId),
          );

          return Array.map(rows, ({ amount, ...of }) => ({
            ...of,
            amount: BigDecimal.normalize(BigDecimal.make(amount, LeaveEntry.scale)),
          }));
        }),
    },
    leaveRequests: {
      ...leaveRequests,
      find: (query: LeaveRequest.LeaveRequestQuery, request: Page.Request = {}) =>
        Effect.flatMap(Tenancy.currentTenant, (tenantId) => {
          const { employeeId } = tables.leaveRequests;
          const { id, departmentId, tenantId: tenant } = tables.employees;
          return leaveRequests.findWhere(query, request, [
            ...when(given(query.employeeIds), (ids) => among(employeeId.name, ids)),
            ...when(
              given(query.departmentIds),
              (ids) =>
                sql`${sql(employeeId.name)} IN (SELECT ${sql(id.name)} FROM ${sql(Table.qualifiedName(tables.employees))} WHERE ${sql(tenant.name)} = ${tenantId} AND ${among(departmentId.name, ids)})`,
            ),
          ]);
        }),
    },
    personalRecords: keptById(PersonalRecord.ENTITY, personalRecords),
    taxNumbers: keptById(TaxNumber.ENTITY, taxNumbers),
    /**
     * Keeps every other command that changes the tenant's chart out until the
     * open unit of work commits: of two at once, the later runs again. Call it
     * before anything else that reads or writes, so that what is then read is
     * still so when it commits.
     */
    hold: Effect.gen(function* () {
      const id = yield* Tenancy.currentTenant;
      const insert = Effect.flatMap(Audit.created, (audit) =>
        charts.insert(new Internal.ChartRow({ id, audit })),
      );
      const row = yield* charts.of(id);
      yield* Option.match(row, {
        onNone: () => insert,
        onSome: (held) => Effect.catchTag(charts.update(held), "InvalidTransition", Effect.die),
      });
    }),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of hr over the host's database, by what they keep. */
export class HrStores extends Context.Service<HrStores, Repositories>()(
  "@effect-biz/orm/hr/internal/stores/HrStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(HrStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(HrStores, make());
}
