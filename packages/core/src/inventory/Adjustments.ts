/**
 * The adjustment service: makes what a warehouse has what somebody found.
 *
 * An adjustment takes stock that was set aside too: whoever was served last
 * waits for more.
 *
 * See {@link Adjustments} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Stock from "./Stock.js";
import * as StockAdjustment from "./StockAdjustment.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "create", "update", "submit", "cancel"] as const;

/** What a caller may do with adjustments. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockAdjustment::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-adjustment", Verb> = Authorization.catalogue({
  resource: "stock-adjustment",
  entityType: StockAdjustment.ENTITY,
  verbs,
});

/** What a command on an adjustment gives. */
type Changed<R = never> = Effect.Effect<
  StockAdjustment.StockAdjustment,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The adjustment service's shape. */
export interface Service {
  /** Drafts an adjustment of the current company's stock. */
  readonly create: (input: StockAdjustment.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft, or makes one that was rejected a draft again. */
  readonly update: (
    id: StockAdjustment.AdjustmentId,
    input: StockAdjustment.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Posts it, or asks for approval when it is worth more than the company's
   * settings say, or the least its approval policy does.
   */
  readonly submit: (
    id: StockAdjustment.AdjustmentId,
    comment?: string,
    version?: number,
  ) => Changed;
  /** Cancels an adjustment that is not posted, and takes back its request for approval. */
  readonly cancel: (id: StockAdjustment.AdjustmentId, version?: number) => Changed;
  /** The adjustment with this id. */
  readonly get: (
    id: StockAdjustment.AdjustmentId,
  ) => Effect.Effect<
    StockAdjustment.StockAdjustment,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Query.Query<StockAdjustment.StockAdjustment>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<StockAdjustment.StockAdjustment>,
    Stock.FindError,
    Parties.CallContext
  >;
}

/**
 * The {@link Adjustments} service.
 *
 * @example
 * ```ts
 * import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
 *
 * console.log(Adjustments.actions.action("submit")); // "stock-adjustment:submit"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Adjustments extends Context.Service<Adjustments, Service>()(
  "@effect-biz/inventory/Adjustments/Adjustments",
) {}

/**
 * What a provider writes of {@link Adjustments}. It keeps the caller's permission in
 * its signature, as it asks for an adjustment to be approved in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Adjustments.create")(function* (raw) {
        const input = yield* validated(StockAdjustment.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Adjustments.update")(function* (id, raw, version) {
        const input = yield* validated(StockAdjustment.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      submit: Effect.fn("Adjustments.submit")(function* (id, comment, version) {
        yield* authorize("submit", id);
        return yield* provider.submit(id, comment, version);
      }),
      cancel: Effect.fn("Adjustments.cancel")(function* (id, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, version);
      }),
      get: Effect.fn("Adjustments.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Adjustments.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
