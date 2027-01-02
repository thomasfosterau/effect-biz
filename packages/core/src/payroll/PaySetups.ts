/**
 * The service over employees' pay setups (`./PaySetup`), which a provider
 * implements.
 *
 * See {@link PaySetups} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type * as Employee from "../hr/Employee.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as PaySetup from "./PaySetup.js";

/** What a caller may do with pay setups. */
export type Verb = "read" | "set";

/**
 * The actions this service authorises, on `PaySetup::"<employee id>"`, for the
 * host's `AuthorizationModel`. Whoever may read one sees what the employee is
 * paid.
 */
export const actions: Authorization.Catalogue<"pay-setup", Verb> = Authorization.catalogue({
  resource: "pay-setup",
  entityType: PaySetup.ENTITY,
  verbs: ["read", "set"],
});

/** What reading a pay setup fails with. */
export type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** The service's methods. */
export interface Service {
  /** An employee's pay setup; `None` when none was ever given. */
  readonly get: (
    id: Employee.EmployeeId,
  ) => Effect.Effect<Option.Option<PaySetup.PaySetup>, ReadError, CallContext>;
  /**
   * Sets an employee's pay setup; what is left out stays. Items are the
   * company's and accounts the employee's, and neither archived nor retired,
   * unless the setup had them already. See `PaySetup.calculationFor` for which
   * amounts are refused, and `PayrollRules.checkDeclaration`.
   */
  readonly set: (
    id: Employee.EmployeeId,
    input: PaySetup.SetInput,
    version?: number,
  ) => Effect.Effect<PaySetup.PaySetup, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /**
   * What is in an employee's pay for the period that a day is in, worked out
   * from their contract and their setup as they are now. The period is one of
   * the calendar that their contract names on that day: it is refused where
   * there is no contract (`payroll.no-contract`), no calendar of that code
   * (`payroll.no-pay-calendar`), or no period yet (`payroll.no-pay-period`).
   */
  readonly periodPay: (
    id: Employee.EmployeeId,
    day: CalendarDate.CalendarDate,
  ) => Effect.Effect<
    PaySetup.PeriodPay,
    ReadError | BizError.ValidationError | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/**
 * The {@link PaySetups} service.
 *
 * @example
 * ```ts
 * import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
 *
 * console.log(PaySetups.actions.action("set")); // "pay-setup:set"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PaySetups extends Context.Service<PaySetups, Service>()(
  "@effect-biz/payroll/PaySetups/PaySetups",
) {}

/** What a provider writes of {@link PaySetups}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.fn("PaySetups.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      set: Effect.fn("PaySetups.set")(function* (id, raw, version) {
        const input = yield* validated(PaySetup.SetInput, raw);
        yield* authorize("set", id);
        return yield* provider.set(id, input, version);
      }),
      periodPay: Effect.fn("PaySetups.periodPay")(function* (id, raw) {
        const day = yield* validated(CalendarDate.CalendarDate, raw);
        yield* authorize("read", id);
        return yield* provider.periodPay(id, day);
      }),
    };
  });
