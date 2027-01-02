/**
 * The department service, which a provider implements: the parts a company
 * is organised in, and who heads each.
 *
 * See {@link Departments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Department from "./Department.js";

/** What a caller may do with departments. */
export type { Verb };

/**
 * The actions this service authorises, on `Department::"<id>"`, for the host's
 * `AuthorizationModel`. Whoever may change a department's head decides
 * who approves what is asked for in it: give `department:update` with care.
 */
export const actions: Authorization.Catalogue<"department", Verb> = Authorization.catalogue({
  resource: "department",
  entityType: Department.ENTITY,
  verbs,
});

/** The department service's methods. */
export interface Service extends Omit<
  Crud<Department.Department, Department.DepartmentId>,
  "archive"
> {
  /** Creates a department of the current company. A code that another has, archived or not, is `AlreadyExists`. */
  readonly create: (
    input: Department.CreateInput,
  ) => Effect.Effect<
    Department.Department,
    CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a department. It may not become part of itself, through any other (`hr.department-cycle`). */
  readonly update: (
    id: Department.DepartmentId,
    input: Department.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Department.Department,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Archives a department, unless a department, a position or somebody who has not left is in it (`hr.department-in-use`). */
  readonly archive: (
    id: Department.DepartmentId,
    version?: number,
  ) => Effect.Effect<
    Department.Department,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/**
 * The {@link Departments} service.
 *
 * @example
 * ```ts
 * import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
 *
 * console.log(Departments.actions.action("create")); // "department:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Departments extends Context.Service<Departments, Service>()(
  "@effect-biz/hr/Departments/Departments",
) {}

/** What a provider writes of {@link Departments}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Departments.create")(function* (raw) {
        const input = yield* validated(Department.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Departments.update")(function* (id, raw, version) {
        const input = yield* validated(Department.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Departments.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Departments.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Departments.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Departments.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
