/**
 * The pay calendar service, which a provider implements: keeps how often each
 * company's employees are paid, and says which periods that comes to.
 *
 * See {@link PayCalendars} for an example.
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
  guarded,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as PayCalendar from "./PayCalendar.js";

/** What a caller may do with pay calendars. */
export type { Verb };

/** The actions this service authorises, on `PayCalendar::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"pay-calendar", Verb> = Authorization.catalogue({
  resource: "pay-calendar",
  entityType: PayCalendar.ENTITY,
  verbs,
});

/** What a provider keeps and answers. */
interface Stored extends Crud<PayCalendar.PayCalendar, PayCalendar.PayCalendarId> {
  /**
   * Creates a pay calendar of the current company. A code that another of
   * the company's has, archived or not, is `AlreadyExists`.
   */
  readonly create: (
    input: PayCalendar.CreateInput,
  ) => Effect.Effect<
    PayCalendar.PayCalendar,
    CommandError | BizError.AlreadyExists,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes a pay calendar. Its frequency and its first day are for good. */
  readonly update: (
    id: PayCalendar.PayCalendarId,
    input: PayCalendar.UpdateInput,
    version?: number,
  ) => Effect.Effect<PayCalendar.PayCalendar, CommandError, CallContext>;
}

/** The pay calendar service's methods. */
export interface Service extends Stored {
  /** The periods of a calendar that any of some days are in: see `PayCalendar.periodsBetween`. */
  readonly periods: (
    id: PayCalendar.PayCalendarId,
    days: PayCalendar.Days,
  ) => Effect.Effect<
    ReadonlyArray<PayCalendar.PayPeriod>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError | BizError.NotFound,
    CallContext
  >;
}

/**
 * The {@link PayCalendars} service.
 *
 * @example
 * ```ts
 * import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
 *
 * console.log(PayCalendars.actions.action("create")); // "pay-calendar:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PayCalendars extends Context.Service<PayCalendars, Service>()(
  "@effect-biz/payroll/PayCalendars/PayCalendars",
) {}

/** What a provider writes of {@link PayCalendars}. */
export type Implementation = Provider.Methods<Stored>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("PayCalendars.create")(function* (raw) {
        const input = yield* validated(PayCalendar.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("PayCalendars.update")(function* (id, raw, version) {
        const input = yield* validated(PayCalendar.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      periods: Effect.fn("PayCalendars.periods")(function* (id, raw) {
        const days = yield* validated(PayCalendar.Days, raw);
        yield* authorize("read", id);
        const calendar = yield* provider.get(id);

        return PayCalendar.periodsBetween(calendar, days);
      }),
      ...guarded("PayCalendars", authorize, provider),
    };
  });
