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
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";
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
          "hr.department.archive": "Departments.archive",
          "hr.department.create": "Departments.create",
          "hr.department.get": "Departments.get",
          "hr.department.list": "Departments.find",
          "hr.department.restore": "Departments.restore",
          "hr.department.update": "Departments.update",
          "hr.employee.archive": "Employees.archive",
          "hr.employee.assign": "Employees.assign",
          "hr.employee.get": "Employees.get",
          "hr.employee.hire": "Employees.hire",
          "hr.employee.list": "Employees.find",
          "hr.employee.managers": "Employees.managersOf",
          "hr.employee.reinstate": "Employees.reinstate",
          "hr.employee.reports": "Employees.reportsOf",
          "hr.employee.restore": "Employees.restore",
          "hr.employee.terminate": "Employees.terminate",
          "hr.employee.update": "Employees.update",
          "hr.position.archive": "Positions.archive",
          "hr.position.create": "Positions.create",
          "hr.position.get": "Positions.get",
          "hr.position.list": "Positions.find",
          "hr.position.restore": "Positions.restore",
          "hr.position.update": "Positions.update",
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
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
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
});
