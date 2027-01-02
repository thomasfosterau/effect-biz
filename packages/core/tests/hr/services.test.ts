/** Unit: what core promises of the services, whatever provider is beneath them. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import type * as Actor from "../../src/Actor.ts";
import * as Authorization from "../../src/Authorization.ts";
import type * as BizError from "../../src/BizError.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as Department from "../../src/hr/Department.ts";
import * as Departments from "../../src/hr/Departments.ts";
import * as Employee from "../../src/hr/Employee.ts";
import * as Employees from "../../src/hr/Employees.ts";
import * as Position from "../../src/hr/Position.ts";
import * as Positions from "../../src/hr/Positions.ts";
import * as HrEvents from "../../src/hr/index.ts";
import * as Party from "../../src/party/Party.ts";
import * as PersonalData from "../../src/PersonalData.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [Departments.actions, Employees.actions, Positions.actions],
    }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    Departments.Departments,
    Effect.flatMap(implementationOf<Departments.Implementation>("Departments"), Departments.make),
  ),
  Layer.effect(
    Employees.Employees,
    Effect.flatMap(implementationOf<Employees.Implementation>("Employees"), Employees.make),
  ),
  Layer.effect(
    Positions.Positions,
    Effect.flatMap(implementationOf<Positions.Implementation>("Positions"), Positions.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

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
  const department = Department.DepartmentId.make(uuid);
  const employee = Employee.EmployeeId.make(uuid);
  const position = Position.PositionId.make(uuid);

  return {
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
    "Employees.managersOf": employees.managersOf(employee),
    "Employees.reportsOf": employees.reportsOf(employee),
    "Employees.archive": employees.archive(employee),
    "Employees.restore": employees.restore(employee),
    "Employees.get": employees.get(employee),
    "Employees.find": employees.find({}),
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

  it.effect("record no personal data in any event", () =>
    Effect.sync(() => {
      const events = [
        HrEvents.DepartmentEvent,
        HrEvents.EmployeeEvent,
        HrEvents.PositionEvent,
      ].flatMap(({ auditTrail }) => auditTrail);
      expect(events.filter(({ event }) => PersonalData.isPersonal(event.payload))).toEqual([]);
      expect(PersonalData.isPersonal(Employee.Employee.fields.startsOn)).toBe(true);
    }),
  );
});
