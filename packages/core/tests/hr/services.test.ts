/** Unit: what core promises of the services, whatever provider is beneath them. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import type * as Actor from "../../src/Actor.ts";
import * as Authorization from "../../src/Authorization.ts";
import type * as BizError from "../../src/BizError.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Checklist from "../../src/hr/Checklist.ts";
import * as Checklists from "../../src/hr/Checklists.ts";
import * as ChecklistTemplate from "../../src/hr/ChecklistTemplate.ts";
import * as ChecklistTemplates from "../../src/hr/ChecklistTemplates.ts";
import * as Department from "../../src/hr/Department.ts";
import * as Departments from "../../src/hr/Departments.ts";
import * as Employee from "../../src/hr/Employee.ts";
import * as Employees from "../../src/hr/Employees.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as EmploymentContract from "../../src/hr/EmploymentContract.ts";
import * as EmploymentContracts from "../../src/hr/EmploymentContracts.ts";
import * as LeaveEntry from "../../src/hr/LeaveEntry.ts";
import * as LeaveLedger from "../../src/hr/LeaveLedger.ts";
import * as LeaveRequest from "../../src/hr/LeaveRequest.ts";
import * as LeaveRequests from "../../src/hr/LeaveRequests.ts";
import * as LeaveType from "../../src/hr/LeaveType.ts";
import * as LeaveTypes from "../../src/hr/LeaveTypes.ts";
import * as Money from "../../src/Money.ts";
import * as Position from "../../src/hr/Position.ts";
import * as Positions from "../../src/hr/Positions.ts";
import * as HrEvents from "../../src/hr/index.ts";
import * as Party from "../../src/party/Party.ts";
import * as PersonalData from "../../src/PersonalData.ts";
import * as PersonalRecord from "../../src/hr/PersonalRecord.ts";
import * as PersonalRecords from "../../src/hr/PersonalRecords.ts";
import * as TaxNumber from "../../src/hr/TaxNumber.ts";
import * as TaxNumbers from "../../src/hr/TaxNumbers.ts";
import { StandIn } from "../provider.fixtures.ts";
import { services } from "./fixtures.ts";

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";

const as =
  (user: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withCompany(Tenancy.CompanyId.make(uuid)),
      Tenancy.withTenant(Tenancy.TenantId.make(uuid)),
    );

const day = CalendarDate.CalendarDate.make("2026-02-02");

const salary: EmploymentContract.Pay = {
  per: "year",
  rate: Money.make(Decimal.make("90000"), Currency.make("AUD")),
  award: Option.none(),
};

type Call = Effect.Effect<
  unknown,
  BizError.BizError,
  | Tenancy.TenantContext
  | Tenancy.CompanyContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal
>;

/** Every method, each by the name the provider is asked for. */
const callsOf = Effect.fnUntraced(function* () {
  const departments = yield* Departments.Departments;
  const employees = yield* Employees.Employees;
  const positions = yield* Positions.Positions;
  const records = yield* PersonalRecords.PersonalRecords;
  const numbers = yield* TaxNumbers.TaxNumbers;
  const department = Department.DepartmentId.make(uuid);
  const employee = Employee.EmployeeId.make(uuid);
  const position = Position.PositionId.make(uuid);
  const contracts = yield* EmploymentContracts.EmploymentContracts;
  const contract = EmploymentContract.EmploymentContractId.make(uuid);
  const templates = yield* ChecklistTemplates.ChecklistTemplates;
  const template = ChecklistTemplate.ChecklistTemplateId.make(uuid);
  const checklists = yield* Checklists.Checklists;
  const checklist = Checklist.ChecklistId.make(uuid);
  const task = Checklist.ChecklistTaskId.make(uuid);

  const types = yield* LeaveTypes.LeaveTypes;
  const leaveType = LeaveType.LeaveTypeId.make(uuid);
  const ledger = yield* LeaveLedger.LeaveLedger;
  const days = { from: day, to: day };
  const requests = yield* LeaveRequests.LeaveRequests;

  return {
    "ChecklistTemplates.create": templates.create({
      kind: "onboarding",
      name: "Everybody",
      tasks: [{ title: "Order a laptop", role: "it", dueAfter: -7, documents: [] }],
    }),
    "ChecklistTemplates.update": templates.update(template, { name: "All" }),
    "ChecklistTemplates.archive": templates.archive(template),
    "ChecklistTemplates.restore": templates.restore(template),
    "ChecklistTemplates.get": templates.get(template),
    "ChecklistTemplates.find": templates.find({}),
    "Checklists.start": checklists.start({ employeeId: employee, templateId: template }),
    "Checklists.complete": checklists.complete(checklist, task),
    "Checklists.waive": checklists.waive(checklist, task),
    "Checklists.reopen": checklists.reopen(checklist, task),
    "Checklists.cancel": checklists.cancel(checklist),
    "Checklists.get": checklists.get(checklist),
    "Checklists.find": checklists.find({}),
    "Departments.create": departments.create({ code: "sales", name: "Sales" }),
    "Departments.update": departments.update(department, { name: "Sales" }),
    "Departments.archive": departments.archive(department),
    "Departments.restore": departments.restore(department),
    "Departments.get": departments.get(department),
    "Departments.find": departments.find({}),
    "Positions.create": positions.create({ title: "Clerk" }),
    "Positions.update": positions.update(position, { title: "Clerk" }),
    "Positions.archive": positions.archive(position),
    "Positions.restore": positions.restore(position),
    "Positions.get": positions.get(position),
    "Positions.find": positions.find({}),
    "Employees.hire": employees.hire({ partyId: Party.PartyId.make(uuid), startsOn: day }),
    "Employees.update": employees.update(employee, { isOnLeave: true }),
    "Employees.assign": employees.assign(employee, { managerId: Option.none() }),
    "Employees.terminate": employees.terminate(employee, { endsOn: day }),
    "Employees.reinstate": employees.reinstate(employee),
    "Employees.finalPay": employees.finalPay(employee),
    "Employees.managersOf": employees.managersOf(employee),
    "Employees.reportsOf": employees.reportsOf(employee),
    "Employees.archive": employees.archive(employee),
    "Employees.restore": employees.restore(employee),
    "Employees.get": employees.get(employee),
    "Employees.find": employees.find({}),
    "EmploymentContracts.start": contracts.start({
      employeeId: employee,
      startsOn: day,
      terms: {
        employmentType: "full-time",
        hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
        pay: salary,
      },
    }),
    "EmploymentContracts.vary": contracts.vary(contract, {
      effectiveFrom: day,
      changes: { pay: salary },
    }),
    "EmploymentContracts.end": contracts.end(contract, { endsOn: day }),
    "EmploymentContracts.reopen": contracts.reopen(contract),
    "EmploymentContracts.archive": contracts.archive(contract),
    "EmploymentContracts.restore": contracts.restore(contract),
    "EmploymentContracts.get": contracts.get(contract),
    "EmploymentContracts.find": contracts.find({}),
    "EmploymentContracts.between": contracts.between({
      employeeIds: [employee],
      days: { from: day, to: day },
    }),
    "LeaveLedger.accrue": ledger.accrue({ days }),
    "LeaveLedger.record": ledger.record({
      employeeId: employee,
      leaveTypeId: leaveType,
      kind: "taking",
      on: day,
      amount: Decimal.one,
    }),
    "LeaveLedger.reverse": ledger.reverse(LeaveEntry.LeaveEntryId.make(uuid)),
    "LeaveLedger.balances": ledger.balances(employee),
    "LeaveLedger.statement": ledger.statement(employee, { leaveTypeId: leaveType, days }),
    "LeaveLedger.find": ledger.find({}),
    "LeaveLedger.liability": ledger.liability(),
    "LeaveRequests.create": requests.create({
      employeeId: employee,
      leaveTypeId: leaveType,
      ...days,
    }),
    "LeaveRequests.find": requests.find({}),
    "LeaveRequests.calendar": requests.calendar({ days }),
    "LeaveTypes.create": types.create({
      code: "annual",
      name: "Annual leave",
      unit: "hour",
      isPaid: true,
    }),
    "LeaveTypes.update": types.update(leaveType, { name: "Holidays" }),
    "LeaveTypes.archive": types.archive(leaveType),
    "LeaveTypes.restore": types.restore(leaveType),
    "LeaveTypes.get": types.get(leaveType),
    "LeaveTypes.find": types.find({}),
    "PersonalRecords.get": records.get(employee),
    "PersonalRecords.set": records.set(employee, { emergencyContacts: [] }),
    "TaxNumbers.get": numbers.get(employee),
    "TaxNumbers.reveal": numbers.reveal(employee),
    "TaxNumbers.set": numbers.set(employee, { scheme: "AU.TFN", value: Redacted.make("1") }),
    "TaxNumbers.check": numbers.check(employee, { scheme: "AU.TFN", value: Redacted.make("1") }),
    "TaxNumbers.remove": numbers.remove(employee),
  } satisfies Readonly<Record<string, Call>>;
});

const asked = StandIn.use((provider) => Ref.get(provider.asked));

layer(services, { buildPerTest: true })("the services of hr over any provider", (it) => {
  it.effect("ask the provider for a caller who may", () =>
    Effect.gen(function* () {
      const all = yield* callsOf();
      yield* Effect.forEach(Record.values<string, Call>(all), (call) => call.pipe(as("ana")), {
        concurrency: 1,
      });
      expect(yield* asked).toEqual(Record.keys(all));
    }),
  );

  it.effect("ask it for nothing when the caller may not, or the input is no good", () =>
    Effect.gen(function* () {
      const outcomes = yield* Effect.forEach(
        Record.values<string, Call>(yield* callsOf()),
        (call) =>
          Effect.match(call.pipe(as("lee")), {
            onSuccess: () => "Accepted",
            onFailure: ({ _tag }) => _tag,
          }),
        { concurrency: 1 },
      );
      expect(Array.dedupe(outcomes)).toEqual(["Forbidden"]);
      const positions = yield* Positions.Positions;
      const untitled = yield* Effect.flip(positions.create({ title: "" }).pipe(as("ana")));
      expect(untitled._tag).toBe("ValidationError");
      expect(yield* asked).toEqual([]);
    }),
  );

  it.effect("lists the requests of somebody who may see only their own", () =>
    Effect.gen(function* () {
      const requests = yield* LeaveRequests.LeaveRequests;
      const kim = Employee.EmployeeId.make(uuid);
      const ana = Employee.EmployeeId.make(uuid.replace("0190", "0191"));
      const find = (query: LeaveRequest.LeaveRequestQuery) => requests.find(query).pipe(as("kim"));
      yield* find({ employeeIds: [kim] });
      const refused = yield* Effect.forEach(
        [{}, { employeeIds: [] }, { eq: { employeeId: kim } }, { employeeIds: [kim, ana] }],
        (query) => Effect.flip(find(query)),
        { concurrency: 1 },
      );
      expect(Array.map(refused, ({ _tag }) => _tag)).toEqual(Array.makeBy(4, () => "Forbidden"));
      expect(yield* asked).toEqual(["LeaveRequests.find"]);
    }),
  );

  it.effect("record no personal data in any event", () =>
    Effect.sync(() => {
      const events = [
        HrEvents.ChecklistEvent,
        HrEvents.ChecklistTemplateEvent,
        HrEvents.DepartmentEvent,
        HrEvents.EmployeeEvent,
        HrEvents.EmploymentContractEvent,
        HrEvents.LeaveEntryEvent,
        HrEvents.LeaveRequestEvent,
        HrEvents.LeaveTypeEvent,
        HrEvents.PersonalRecordEvent,
        HrEvents.PositionEvent,
        HrEvents.TaxNumberEvent,
      ].flatMap(({ auditTrail }) => auditTrail);
      expect(events.filter(({ event }) => PersonalData.isPersonal(event.payload))).toEqual([]);
      const { dateOfBirth, emergencyContacts } = PersonalRecord.PersonalRecord.fields;
      const personal = [
        Employee.Employee.fields.startsOn,
        dateOfBirth,
        emergencyContacts,
        LeaveEntry.LeaveEntry.fields.note,
        LeaveRequest.LeaveRequest.fields.note,
        TaxNumber.SetInput.fields.value,
      ];
      expect(Array.map(personal, PersonalData.isPersonal)).toEqual(Array.map(personal, () => true));
    }),
  );
});
