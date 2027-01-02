/** Unit: both surfaces ask the same of the services, whatever provider is beneath them. */
import { layer } from "@effect/vitest";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Position from "@thomasfosterau/effect-biz/hr/Position";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, sendRpc, signIn, user } from "./Api.fixtures.ts";
import { services } from "./fixtures.ts";

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("hr over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "employee-tax-numbers.tax-number.get": "TaxNumbers.get",
          "employee-tax-numbers.tax-number.remove": "TaxNumbers.remove",
          "employee-tax-numbers.tax-number.reveal": "TaxNumbers.reveal",
          "employee-tax-numbers.tax-number.set": "TaxNumbers.set",
          "hr.checklist-template.archive": "ChecklistTemplates.archive",
          "hr.checklist-template.create": "ChecklistTemplates.create",
          "hr.checklist-template.get": "ChecklistTemplates.get",
          "hr.checklist-template.list": "ChecklistTemplates.find",
          "hr.checklist-template.restore": "ChecklistTemplates.restore",
          "hr.checklist-template.update": "ChecklistTemplates.update",
          "hr.checklist.cancel": "Checklists.cancel",
          "hr.checklist.complete-task": "Checklists.complete",
          "hr.checklist.get": "Checklists.get",
          "hr.checklist.list": "Checklists.find",
          "hr.checklist.reopen-task": "Checklists.reopen",
          "hr.checklist.start": "Checklists.start",
          "hr.checklist.waive-task": "Checklists.waive",
          "hr.contract.archive": "EmploymentContracts.archive",
          "hr.contract.end": "EmploymentContracts.end",
          "hr.contract.get": "EmploymentContracts.get",
          "hr.contract.list": "EmploymentContracts.find",
          "hr.contract.reopen": "EmploymentContracts.reopen",
          "hr.contract.restore": "EmploymentContracts.restore",
          "hr.contract.segments": "EmploymentContracts.between",
          "hr.contract.start": "EmploymentContracts.start",
          "hr.contract.vary": "EmploymentContracts.vary",
          "hr.department.archive": "Departments.archive",
          "hr.department.create": "Departments.create",
          "hr.department.get": "Departments.get",
          "hr.department.list": "Departments.find",
          "hr.department.restore": "Departments.restore",
          "hr.department.update": "Departments.update",
          "hr.employee.archive": "Employees.archive",
          "hr.employee.assign": "Employees.assign",
          "hr.employee.final-pay": "Employees.finalPay",
          "hr.employee.get": "Employees.get",
          "hr.employee.hire": "Employees.hire",
          "hr.employee.list": "Employees.find",
          "hr.employee.managers": "Employees.managersOf",
          "hr.employee.reinstate": "Employees.reinstate",
          "hr.employee.reports": "Employees.reportsOf",
          "hr.employee.restore": "Employees.restore",
          "hr.employee.terminate": "Employees.terminate",
          "hr.employee.update": "Employees.update",
          "hr.personal-record.get": "PersonalRecords.get",
          "hr.personal-record.set": "PersonalRecords.set",
          "hr.position.archive": "Positions.archive",
          "hr.position.create": "Positions.create",
          "hr.position.get": "Positions.get",
          "hr.position.list": "Positions.find",
          "hr.position.restore": "Positions.restore",
          "hr.position.update": "Positions.update",
          "leave-requests.request.calendar": "LeaveRequests.calendar",
          "leave-requests.request.cancel": "LeaveRequests.get, LeaveRequests.cancel",
          "leave-requests.request.confirm": "LeaveRequests.get, LeaveRequests.confirm",
          "leave-requests.request.create": "LeaveRequests.create",
          "leave-requests.request.get": "LeaveRequests.get",
          "leave-requests.request.list": "LeaveRequests.find",
          "leave-requests.request.revise": "LeaveRequests.get, LeaveRequests.revise",
          "leave-requests.request.submit": "LeaveRequests.get, LeaveRequests.submit",
          "leave-requests.request.update": "LeaveRequests.get, LeaveRequests.update",
          "leave.balance.liability": "LeaveLedger.liability",
          "leave.balance.list": "LeaveLedger.balances",
          "leave.balance.statement": "LeaveLedger.statement",
          "leave.entry.accrue": "LeaveLedger.accrue",
          "leave.entry.list": "LeaveLedger.find",
          "leave.entry.record": "LeaveLedger.record",
          "leave.entry.reverse": "LeaveLedger.reverse",
          "leave.leave-type.archive": "LeaveTypes.archive",
          "leave.leave-type.create": "LeaveTypes.create",
          "leave.leave-type.get": "LeaveTypes.get",
          "leave.leave-type.list": "LeaveTypes.find",
          "leave.leave-type.restore": "LeaveTypes.restore",
          "leave.leave-type.update": "LeaveTypes.update",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        // A request is read first, for the employee whose leave the caller may not touch.
        Record.filter(
          { ...http, ...rpc },
          (outcome) => !/^(LeaveRequests\.get)?: Forbidden/.test(outcome),
        ),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("finds employees by where they are, as either surface asks", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* clients;
      const { answer, given } = yield* StandIn;
      yield* Ref.set(answer, { items: [], nextCursor: Option.none() });
      const day = CalendarDate.CalendarDate.make("2026-02-02");
      const departmentId = Department.DepartmentId.make(uuid);
      const positionId = Position.PositionId.make(uuid);
      const managerId = Employee.EmployeeId.make(uuid);
      const holding = {
        departmentIds: [departmentId],
        positionIds: [positionId],
        managerIds: [managerId],
        employedOn: day,
      };

      yield* http.hr["employee.list"]({
        query: { departmentId, positionId, managerId, employedOn: day, page: { size: 5 } },
      });
      expect(yield* Ref.get(given)).toMatchObject([holding, { limit: 5 }]);
      yield* rpc["hr.employee.list"]({ query: {}, page: { limit: 5 }, holding });
      expect(yield* Ref.get(given)).toMatchObject([holding, { limit: 5 }]);
    }).pipe(as("ana")),
  );

  it.effect("finds contracts and checklists by the day, as either surface asks", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* clients;
      const { answer, given } = yield* StandIn;
      yield* Ref.set(answer, { items: [], nextCursor: Option.none() });
      const day = CalendarDate.CalendarDate.make("2026-02-02");

      yield* http.hr["contract.list"]({ query: { inForceOn: day } });
      expect(yield* Ref.get(given)).toMatchObject([{ inForceOn: day }, {}]);
      yield* rpc["hr.contract.list"]({ query: {}, page: {}, holding: { inForceOn: day } });
      expect(yield* Ref.get(given)).toMatchObject([{ inForceOn: day }, {}]);

      const holding = { isOpen: false, overdueOn: day };
      yield* http.hr["checklist.list"]({ query: { isOpen: "false", overdueOn: day } });
      expect(yield* Ref.get(given)).toMatchObject([holding, {}]);
      yield* rpc["hr.checklist.list"]({ query: {}, page: {}, holding });
      expect(yield* Ref.get(given)).toMatchObject([holding, {}]);
    }).pipe(as("ana")),
  );

  it.effect("repeats no tax number when it refuses one", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const number = "123456782";
      const refused = yield* Effect.forEach(
        [Number(number), number.repeat(20), { number }],
        (value) =>
          sendRpc("employee-tax-numbers.tax-number.set", {
            id: uuid,
            input: { scheme: "AU.TFN", value },
          }),
        { concurrency: 1 },
      );
      expect(refused.join()).toContain("Expected string");
      expect(refused.join()).not.toContain(number);
    }).pipe(as("ana")),
  );
});
