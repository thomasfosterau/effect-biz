/**
 * The replenishment service: turns what stock or a plan needs into
 * suggestions of what to order of whom, and those into draft orders or a
 * draft requisition.
 *
 * What is needed comes from inventory or planning, through the provider's
 * subscribers or the workflow of
 * `./ReplenishmentWorkflow`. A suggestion orders at least the supplier's
 * minimum, and a multiple of theirs, at their price, and says when to order
 * by their lead time.
 *
 * See {@link Replenishment} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as Suggestion from "./Suggestion.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["suggest", "list", "accept", "dismiss"] as const;

/** What a caller may do with suggestions. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseSuggestion::"*"`, for the
 * host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"purchase-suggestion", Verb> =
  Authorization.catalogue({
    resource: "purchase-suggestion",
    entityType: Suggestion.ENTITY,
    verbs,
  });

/** What a command on suggestions gives: each as it is after. */
type Settled = Effect.Effect<
  ReadonlyArray<Suggestion.Suggestion>,
  PurchaseOrders.ChangeError,
  Parties.CallContext
>;

/** The replenishment service's shape. */
export interface Service {
  /**
   * Suggests what to order for what a run of the current company's found to be
   * needed. A run's need of a variant in a warehouse counts once, and takes
   * the place of what an earlier run needed that is open still. It gives those
   * that are new or changed.
   */
  readonly suggest: (
    input: Suggestion.SuggestInput,
  ) => Effect.Effect<
    ReadonlyArray<Suggestion.Suggestion>,
    PurchaseOrders.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** One page of the tenant's that match, whatever became of them. */
  readonly find: (
    query: Suggestion.SuggestionQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Suggestion.Suggestion>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /**
   * One page of those that are open and match, together by supplier, currency
   * and warehouse. A group that is on two pages is in both.
   */
  readonly suggestions: (
    query?: Suggestion.SuggestionQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Suggestion.Group>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /**
   * Accepts suggestions. They become draft orders, one for each supplier,
   * currency and warehouse, on the terms there are now; or with
   * `as: "requisition"` a draft requisition, for whoever may not order
   * without approval. It takes `purchase-order:create` or
   * `purchase-requisition:create` too.
   *
   * Each document commits by itself. When one fails, those before it stay, and
   * calling again with the same suggestions goes on with the rest.
   */
  readonly accept: (input: Suggestion.AcceptInput) => Settled;
  /** Dismisses open suggestions. A later run may suggest the same again. */
  readonly dismiss: (input: Suggestion.DismissInput) => Settled;
}

/**
 * The {@link Replenishment} service.
 *
 * @example
 * ```ts
 * import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
 *
 * console.log(Replenishment.actions.action("accept")); // "purchase-suggestion:accept"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Replenishment extends Context.Service<Replenishment, Service>()(
  "@effect-biz/purchasing/Replenishment/Replenishment",
) {}

/**
 * What a provider writes of {@link Replenishment}. It keeps the caller's permission in
 * its signature, as it reads parties in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeOrder = authorizing(authorizer, PurchaseOrders.actions);
    const authorizeRequisition = authorizing(authorizer, PurchaseRequisitions.actions);
    return {
      suggest: Effect.fn("Replenishment.suggest")(function* (raw) {
        const input = yield* validated(Suggestion.SuggestInput, raw);
        yield* authorize("suggest", "*");
        return yield* provider.suggest(input);
      }),
      find: Effect.fn("Replenishment.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      suggestions: Effect.fn("Replenishment.suggestions")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.suggestions(query, request);
      }),
      accept: Effect.fn("Replenishment.accept")(function* (raw) {
        const input = yield* validated(Suggestion.AcceptInput, raw);
        yield* authorize("accept", "*");
        yield* input.as === "requisition"
          ? authorizeRequisition("create", "*")
          : authorizeOrder("create", "*");
        return yield* provider.accept(input);
      }),
      dismiss: Effect.fn("Replenishment.dismiss")(function* (raw) {
        const input = yield* validated(Suggestion.DismissInput, raw);
        yield* authorize("dismiss", "*");
        return yield* provider.dismiss(input);
      }),
    };
  });
