/**
 * The routing service, which a provider implements: which queue the current
 * company's new tickets go to.
 *
 * It keeps the rules (`./RoutingRules`). The provider's subscriber runs them,
 * once for each ticket, after the ticket was opened.
 *
 * See {@link TicketRouting} for an example.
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
import * as RoutingRules from "./RoutingRules.js";

const verbs = ["read", "configure"] as const;

/** What a caller may do with a company's routing rules. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `TicketRouting::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ticket-routing", Verb> = Authorization.catalogue({
  resource: "ticket-routing",
  entityType: RoutingRules.ENTITY,
  verbs,
});

/** The routing service's methods. */
export interface Service {
  /** The current company's rules; `None` for one that has set none, whose tickets go to no queue. */
  readonly get: Effect.Effect<
    Option.Option<RoutingRules.RoutingRules>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets which queue the current company's new tickets go to; what is left
   * out stays. A queue named is an active one of the company's
   * (`service.unknown-queue`). No ticket that was routed already moves.
   */
  readonly configure: (
    input: RoutingRules.ConfigureInput,
    version?: number,
  ) => Effect.Effect<
    RoutingRules.RoutingRules,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link TicketRouting} service.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import type * as Queue from "@thomasfosterau/effect-biz/service/Queue";
 * import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
 *
 * const route = (billing: Queue.QueueId, everybody: Queue.QueueId) =>
 *   Effect.gen(function* () {
 *     const routing = yield* TicketRouting.TicketRouting;
 *     yield* routing.configure({
 *       rules: [{ name: "Billing", when: { categories: ["Billing"] }, queueId: billing }],
 *       defaultQueueId: Option.some(everybody),
 *     });
 *   });
 * console.log(typeof route); // "function"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TicketRouting extends Context.Service<TicketRouting, Service>()(
  "@effect-biz/service/TicketRouting/TicketRouting",
) {}

/** What a provider writes of {@link TicketRouting}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("TicketRouting.get"),
      ),
      configure: Effect.fn("TicketRouting.configure")(function* (raw, version) {
        const input = yield* validated(RoutingRules.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input, version);
      }),
    };
  });
