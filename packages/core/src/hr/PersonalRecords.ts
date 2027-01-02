/**
 * The service over employees' personal details (`./PersonalRecord`), which a
 * provider implements.
 *
 * See {@link PersonalRecords} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Employee from "./Employee.js";
import * as PersonalRecord from "./PersonalRecord.js";

/** What a caller may do with personal details. */
export type Verb = "read" | "set";

/**
 * The actions this service authorises, on `PersonalRecord::"<employee id>"`,
 * for the host's `AuthorizationModel`. Reading employees gives neither.
 */
export const actions: Authorization.Catalogue<"personal-record", Verb> = Authorization.catalogue({
  resource: "personal-record",
  entityType: PersonalRecord.ENTITY,
  verbs: ["read", "set"],
});

/** The service's methods. */
export interface Service {
  /** An employee's personal details; `None` when none were ever given. */
  readonly get: (
    id: Employee.EmployeeId,
  ) => Effect.Effect<
    Option.Option<PersonalRecord.PersonalRecord>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** Sets an employee's personal details; what is left out stays. */
  readonly set: (
    id: Employee.EmployeeId,
    input: PersonalRecord.SetInput,
    version?: number,
  ) => Effect.Effect<PersonalRecord.PersonalRecord, CommandError, CallContext>;
}

/**
 * The {@link PersonalRecords} service.
 *
 * @example
 * ```ts
 * import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
 *
 * console.log(PersonalRecords.actions.action("read")); // "personal-record:read"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PersonalRecords extends Context.Service<PersonalRecords, Service>()(
  "@effect-biz/hr/PersonalRecords/PersonalRecords",
) {}

/** What a provider writes of {@link PersonalRecords}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("PersonalRecords.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      set: Effect.fn("PersonalRecords.set")(function* (id, raw, version) {
        const input = yield* validated(PersonalRecord.SetInput, raw);
        yield* authorize("set", id);
        return yield* provider.set(id, input, version);
      }),
    };
  });
