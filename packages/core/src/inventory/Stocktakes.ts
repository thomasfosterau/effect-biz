/**
 * The stocktake service: counts what a warehouse has, all of it at once or
 * some of it now and then, and puts right what is not as expected.
 *
 * See {@link Stocktakes} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import type * as Stock from "./Stock.js";
import * as Stocktake from "./Stocktake.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const verbs = ["read", "open", "count", "submit", "cancel"] as const;

/** What a caller may do with stocktakes. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Stocktake::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stocktake", Verb> = Authorization.catalogue({
  resource: "stocktake",
  entityType: Stocktake.ENTITY,
  verbs,
});

/** What a command on a stocktake gives. */
type Changed<R = never> = Effect.Effect<
  Stocktake.Stocktake,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The stocktake service's shape. */
export interface Service {
  /** Opens a stocktake of the current company's, of what is there now of what it names. */
  readonly open: (input: Stocktake.OpenInput) => Changed<Tenancy.CompanyContext>;
  /**
   * Opens a stocktake of what has not been counted for as long as its class
   * allows, what was counted longest ago first; `None` when nothing is due. A
   * host runs it on a schedule. What another stocktake has open is left to it.
   */
  readonly openDue: (
    input: Stocktake.CycleInput,
  ) => Effect.Effect<
    Option.Option<Stocktake.Stocktake>,
    Stock.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Says how much there was. The last count of a line is the one that holds. */
  readonly count: (
    id: Stocktake.StocktakeId,
    input: Stocktake.CountInput,
    version?: number,
  ) => Changed;
  /**
   * Posts the differences, or asks for approval when they are worth more than
   * the company's settings say. Lines that nobody counted are refused, unless
   * they are to be left as they are.
   */
  readonly submit: (
    id: Stocktake.StocktakeId,
    options?: { readonly leaveUncounted?: boolean; readonly comment?: string },
    version?: number,
  ) => Changed;
  /** Cancels a stocktake that is not posted, and takes back its request for approval. */
  readonly cancel: (id: Stocktake.StocktakeId, version?: number) => Changed;
  /** The stocktake with this id; without what is expected, while it is counted blind. */
  readonly get: (
    id: Stocktake.StocktakeId,
  ) => Effect.Effect<
    Stocktake.Stocktake,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match; without what is expected, of those counted blind. */
  readonly find: (
    query: Query.Query<Stocktake.Stocktake>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Stocktake.Stocktake>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Stocktakes} service.
 *
 * @example
 * ```ts
 * import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
 *
 * console.log(Stocktakes.actions.action("count")); // "stocktake:count"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Stocktakes extends Context.Service<Stocktakes, Service>()(
  "@effect-biz/inventory/Stocktakes/Stocktakes",
) {}

/**
 * What a provider writes of {@link Stocktakes}. It keeps the caller's permission in
 * its signature, as it asks for a stocktake to be approved in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      open: Effect.fn("Stocktakes.open")(function* (raw) {
        const input = yield* validated(Stocktake.OpenInput, raw);
        yield* authorize("open", "*");
        return yield* provider.open(input);
      }),
      openDue: Effect.fn("Stocktakes.openDue")(function* (raw) {
        const input = yield* validated(Stocktake.CycleInput, raw);
        yield* authorize("open", "*");
        return yield* provider.openDue(input);
      }),
      count: Effect.fn("Stocktakes.count")(function* (id, raw, version) {
        const input = yield* validated(Stocktake.CountInput, raw);
        yield* authorize("count", id);
        return yield* provider.count(id, input, version);
      }),
      submit: Effect.fn("Stocktakes.submit")(function* (id, options = {}, version) {
        yield* authorize("submit", id);
        return yield* provider.submit(id, options, version);
      }),
      cancel: Effect.fn("Stocktakes.cancel")(function* (id, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, version);
      }),
      get: Effect.fn("Stocktakes.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Stocktakes.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
