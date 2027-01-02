/**
 * The targets service, which a provider implements: how long staff have to
 * answer the current company's tickets and to resolve them, and what says
 * that a time is near or was missed.
 *
 * It keeps the hours and targets (`./ResponseTargets`). Each ticket keeps its
 * own clocks (`./ResponseClock`).
 *
 * See {@link TicketTargets} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as ResponseTargets from "./ResponseTargets.js";
import type * as Ticket from "./Ticket.js";

const verbs = ["read", "configure", "apply", "announce"] as const;

/** What a caller may do with a company's targets. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `TicketTargets::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ticket-targets", Verb> = Authorization.catalogue({
  resource: "ticket-targets",
  entityType: ResponseTargets.ENTITY,
  verbs,
});

/** The targets service's methods. */
export interface Service {
  /** The current company's hours and targets; `None` for one that has set none. */
  readonly get: Effect.Effect<
    Option.Option<ResponseTargets.ResponseTargets>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets the current company's hours and targets, for the tickets opened from
   * then on. Those that are open keep the times they have until `applyToOpen`.
   * A queue named is an active one of the company's (`service.unknown-queue`).
   */
  readonly configure: (
    input: ResponseTargets.ConfigureInput,
    version?: number,
  ) => Effect.Effect<
    ResponseTargets.ResponseTargets,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Gives the current company's unfinished tickets the targets as they are
   * now, and answers with the tickets whose times changed. The time a ticket
   * has used still counts. One that had no clock begins one now.
   */
  readonly applyToOpen: Effect.Effect<
    ReadonlyArray<Ticket.TicketId>,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Records each time of the current company's tickets that is near or was
   * missed since the last run, moves those that were missed to the queue
   * their target names, and answers with the tickets it told of. For a job
   * that runs every few minutes: running twice, or late, records each once.
   */
  readonly announceDue: Effect.Effect<
    ReadonlyArray<Ticket.TicketId>,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link TicketTargets} service.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import * as BusinessHours from "@thomasfosterau/effect-biz/service/BusinessHours";
 * import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
 *
 * const weekdays = [1, 2, 3, 4, 5].map(
 *   (day) => new BusinessHours.Opening({ day, from: "09:00", to: "17:00" }),
 * );
 *
 * // An answer within an hour when it is urgent, and within a working day when it is not.
 * const configure = Effect.gen(function* () {
 *   const targets = yield* TicketTargets.TicketTargets;
 *   yield* targets.configure({
 *     hours: new BusinessHours.BusinessHours({
 *       timeZone: "Australia/Sydney",
 *       openings: [weekdays[0]!, ...weekdays.slice(1)],
 *       holidays: Option.none(),
 *     }),
 *     targets: [
 *       { name: "Urgent", when: { priorities: ["urgent"] }, firstResponse: 60, warnBefore: 15 },
 *       { name: "Everything", when: {}, firstResponse: 480, resolution: 2400 },
 *     ],
 *   });
 * });
 * console.log(Effect.isEffect(configure)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TicketTargets extends Context.Service<TicketTargets, Service>()(
  "@effect-biz/service/TicketTargets/TicketTargets",
) {}

/** What a provider writes of {@link TicketTargets}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("TicketTargets.get"),
      ),
      configure: Effect.fn("TicketTargets.configure")(function* (raw, version) {
        const input = yield* validated(ResponseTargets.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input, version);
      }),
      applyToOpen: Effect.andThen(authorize("apply", "*"), provider.applyToOpen).pipe(
        Effect.withSpan("TicketTargets.applyToOpen"),
      ),
      announceDue: Effect.andThen(authorize("announce", "*"), provider.announceDue).pipe(
        Effect.withSpan("TicketTargets.announceDue"),
      ),
    };
  });
