/**
 * The employee service, which a provider implements: hires people, puts them
 * in the business and ends their employment, and says who reports to whom.
 *
 * See {@link Employees} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Employee from "./Employee.js";
import type * as FinalPay from "./FinalPay.js";

/** What a caller may do with employees. */
export type Verb =
  | "hire"
  | "read"
  | "list"
  | "update"
  | "assign"
  | "terminate"
  | "read-final-pay"
  | "archive"
  | "restore";

/**
 * The actions this service authorises, on `Employee::"<id>"`, for the host's
 * `AuthorizationModel`. `employee:assign` decides who somebody reports to,
 * and so who approves what they ask for: give it with care.
 * `employee:read-final-pay` shows why somebody left, and what they were paid.
 */
export const actions: Authorization.Catalogue<"employee", Verb> = Authorization.catalogue({
  resource: "employee",
  entityType: Employee.ENTITY,
  verbs: [
    "hire",
    "read",
    "list",
    "update",
    "assign",
    "terminate",
    "read-final-pay",
    "archive",
    "restore",
  ],
});

/** What a command on a stored employee gives. */
type Changed = Effect.Effect<
  Employee.Employee,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** What reading some employees gives. */
type Read = Effect.Effect<
  ReadonlyArray<Employee.Employee>,
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.NotFound
  | BizError.ValidationError
  | BizError.BusinessRuleViolation,
  CallContext
>;

/** The employee service's methods. */
export interface Service extends Crud<
  Employee.Employee,
  Employee.EmployeeId,
  Employee.EmployeeQuery
> {
  /**
   * Hires somebody for the current company, and gives their party the role
   * `"employee"`, which takes `party:read` and `party:update` of it where the
   * party has no such role yet. A party that is no person is refused
   * (`hr.employee-not-person`), as is somebody who works for the company
   * already on any of the days, by an archived employee too
   * (`hr.already-employed`). A number that another has is `AlreadyExists`.
   */
  readonly hire: (
    input: Employee.HireInput,
  ) => Effect.Effect<
    Employee.Employee,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes an employee's own fields. Another first day is refused as `hire` refuses one. */
  readonly update: (
    id: Employee.EmployeeId,
    input: Employee.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Puts an employee in a department or a position, or under a manager. The
   * department and the position are the company's own, and active. The manager
   * may work for another of the tenant's companies, but not report to the
   * employee, by name, through anybody (`hr.manager-cycle`).
   */
  readonly assign: (
    id: Employee.EmployeeId,
    input: Employee.AssignInput,
    version?: number,
  ) => Changed;
  /**
   * Gives an employment its last day, or another one. Until then nothing
   * changes, and nothing else needs to be called on the day. It keeps the
   * party's role. Call it again to put the day or the reason right.
   */
  readonly terminate: (
    id: Employee.EmployeeId,
    input: Employee.TerminateInput,
    version?: number,
  ) => Changed;
  /**
   * Takes back an employment's last day, and why it was to end. It is refused when they were hired
   * again since (`hr.already-employed`).
   */
  readonly reinstate: (id: Employee.EmployeeId, version?: number) => Changed;
  /**
   * What payroll needs to settle with an employee who was given a last day
   * (`hr.not-terminated`). It takes `employee:read-final-pay`.
   */
  readonly finalPay: (
    id: Employee.EmployeeId,
  ) => Effect.Effect<
    FinalPay.FinalPay,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.NotFound
    | BizError.ValidationError
    | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Everybody an employee answers to today, the nearest first (`./Reporting`). */
  readonly managersOf: (id: Employee.EmployeeId) => Read;
  /** Everybody who reports to an employee today. It takes `employee:list`. */
  readonly reportsOf: (id: Employee.EmployeeId) => Read;
}

/**
 * The {@link Employees} service.
 *
 * @example
 * ```ts
 * import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
 *
 * console.log(Employees.actions.action("hire")); // "employee:hire"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Employees extends Context.Service<Employees, Service>()(
  "@effect-biz/hr/Employees/Employees",
) {}

/**
 * What a provider writes of {@link Employees}. `hire` keeps the permissions
 * it asks for, as it reads and changes the person's party as the caller.
 */
export type Implementation = Provider.Methods<Omit<Service, "hire">> & Pick<Service, "hire">;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      hire: Effect.fn("Employees.hire")(function* (raw) {
        const input = yield* validated(Employee.HireInput, raw);
        yield* authorize("hire", "*");
        return yield* provider.hire(input);
      }),
      update: Effect.fn("Employees.update")(function* (id, raw, version) {
        const input = yield* validated(Employee.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      assign: Effect.fn("Employees.assign")(function* (id, raw, version) {
        const input = yield* validated(Employee.AssignInput, raw);
        yield* authorize("assign", id);
        return yield* provider.assign(id, input, version);
      }),
      terminate: Effect.fn("Employees.terminate")(function* (id, raw, version) {
        const input = yield* validated(Employee.TerminateInput, raw);
        yield* authorize("terminate", id);
        return yield* provider.terminate(id, input, version);
      }),
      reinstate: Effect.fn("Employees.reinstate")(function* (id, version) {
        yield* authorize("terminate", id);
        return yield* provider.reinstate(id, version);
      }),
      finalPay: Effect.fn("Employees.finalPay")(function* (id) {
        yield* authorize("read-final-pay", id);
        return yield* provider.finalPay(id);
      }),
      managersOf: Effect.fn("Employees.managersOf")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.managersOf(id);
      }),
      reportsOf: Effect.fn("Employees.reportsOf")(function* (id) {
        yield* authorize("list", "*");
        return yield* provider.reportsOf(id);
      }),
      archive: Effect.fn("Employees.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Employees.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Employees.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Employees.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
