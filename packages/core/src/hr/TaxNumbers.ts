/**
 * The service that keeps employees' tax numbers, which a provider implements
 * over the host's `SecretStore`. It is a host's choice: nothing else in the
 * module needs it, and a host that does not provide it stores no tax number.
 *
 * See {@link TaxNumbers} for an example.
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
import type * as Redacted from "effect/Redacted";
import type * as Employee from "./Employee.js";
import * as TaxNumber from "./TaxNumber.js";

/** What a caller may do with tax numbers. */
export type Verb = "read" | "reveal" | "set" | "remove";

/**
 * The actions this service authorises, on `TaxNumber::"<employee id>"`, for
 * the host's `AuthorizationModel`. `read` says whether there is a number, and
 * only `reveal` gives it: that is for whoever runs payroll.
 */
export const actions: Authorization.Catalogue<"tax-number", Verb> = Authorization.catalogue({
  resource: "tax-number",
  entityType: TaxNumber.ENTITY,
  verbs: ["read", "reveal", "set", "remove"],
});

/** What reading fails with. */
type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** The service's methods. */
export interface Service {
  /** Where an employee's tax number is, without the number; `None` when none was ever given. */
  readonly get: (
    id: Employee.EmployeeId,
  ) => Effect.Effect<Option.Option<TaxNumber.TaxNumber>, ReadError, CallContext>;
  /** An employee's tax number. An employee who has given none is `NotFound`. */
  readonly reveal: (
    id: Employee.EmployeeId,
  ) => Effect.Effect<Redacted.Redacted, ReadError, CallContext>;
  /**
   * Keeps an employee's tax number, in place of any there. Its scheme's rules
   * are those of the host's `IdentifierSchemes`, and a number that breaks them
   * is refused without being repeated.
   */
  readonly set: (
    id: Employee.EmployeeId,
    input: TaxNumber.SetInput,
    version?: number,
  ) => Effect.Effect<TaxNumber.TaxNumber, CommandError, CallContext>;
  /**
   * Checks that {@link Service.set} would take a number, and keeps nothing of
   * it. It takes the permission to set one.
   */
  readonly check: (
    id: Employee.EmployeeId,
    input: TaxNumber.SetInput,
  ) => Effect.Effect<void, CommandError, CallContext>;
  /** Deletes an employee's tax number, for good. */
  readonly remove: (
    id: Employee.EmployeeId,
    version?: number,
  ) => Effect.Effect<TaxNumber.TaxNumber, CommandError, CallContext>;
}

/**
 * The {@link TaxNumbers} service.
 *
 * @example
 * ```ts
 * import * as TaxNumbers from "@thomasfosterau/effect-biz/hr/TaxNumbers";
 *
 * console.log(TaxNumbers.actions.action("reveal")); // "tax-number:reveal"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TaxNumbers extends Context.Service<TaxNumbers, Service>()(
  "@effect-biz/hr/TaxNumbers/TaxNumbers",
) {}

/** What a provider writes of {@link TaxNumbers}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("TaxNumbers.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      reveal: Effect.fn("TaxNumbers.reveal")(function* (id) {
        yield* authorize("reveal", id);
        return yield* provider.reveal(id);
      }),
      set: Effect.fn("TaxNumbers.set")(function* (id, raw, version) {
        const input = yield* validated(TaxNumber.SetInput, raw);
        yield* authorize("set", id);
        return yield* provider.set(id, input, version);
      }),
      check: Effect.fn("TaxNumbers.check")(function* (id, raw) {
        const input = yield* validated(TaxNumber.SetInput, raw);
        yield* authorize("set", id);
        return yield* provider.check(id, input);
      }),
      remove: Effect.fn("TaxNumbers.remove")(function* (id, version) {
        yield* authorize("remove", id);
        return yield* provider.remove(id, version);
      }),
    };
  });
