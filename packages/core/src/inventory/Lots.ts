/**
 * The lot service: what is known of lots and serial numbers, and where they
 * came from and went.
 *
 * A lot is registered with the first move of it, or before that. When goods
 * are made of a lot, the lots that came of them are traced with it.
 *
 * See {@link Lots} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import * as Lot from "./Lot.js";
import type * as Stock from "./Stock.js";
import * as StockMove from "./StockMove.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const verbs = ["read", "register", "update"] as const;

/** What a caller may do with lots. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockLot::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-lot", Verb> = Authorization.catalogue({
  resource: "stock-lot",
  entityType: Lot.ENTITY,
  verbs,
});

/** Which way to trace: to what a lot was made of, or to what became of it. */
export const Direction = Schema.Literals(["backward", "forward"]);

/** Which way to trace. */
export type Direction = typeof Direction.Type;

/** Where a lot came from or went, with every lot on the way. */
export const Trace = Schema.Struct({
  /** The lot asked for, and those it was made of or that were made of it. */
  lots: Schema.Array(Lot.Lot),
  /**
   * Their moves in or out of the warehouses that way: the receipts they came
   * with, or the shipments they left with, and what was made of what.
   */
  moves: Schema.Array(StockMove.StockMove),
});

/** Where a lot came from or went. */
export type Trace = typeof Trace.Type;

/** The lot service's shape. */
export interface Service {
  /**
   * Registers a lot or serial number of the current company's before anything
   * of it moves. A code that another of the variant's has is `AlreadyExists`.
   */
  readonly register: (
    input: Lot.RegisterInput,
  ) => Effect.Effect<
    Lot.Lot,
    Stock.ChangeError | BizError.AlreadyExists,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes what is known of a lot. */
  readonly update: (
    id: Lot.LotId,
    input: Lot.UpdateInput,
    version?: number,
  ) => Effect.Effect<Lot.Lot, Parties.CommandError, Parties.CallContext>;
  /** The lot with this id. */
  readonly get: (
    id: Lot.LotId,
  ) => Effect.Effect<
    Lot.Lot,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match: with `expiresBy`, those that expire soon or have. */
  readonly find: (
    query: Lot.LotQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Lot.Lot>, Stock.FindError, Parties.CallContext>;
  /**
   * Follows a lot back to the receipts of it and of what it was made of, or
   * on to the shipments of it and of what was made of it. What went into and
   * came out of production is of one batch when the moves name one document.
   */
  readonly trace: (
    id: Lot.LotId,
    direction: Direction,
  ) => Effect.Effect<
    Trace,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
}

/**
 * The {@link Lots} service.
 *
 * @example
 * ```ts
 * import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
 *
 * console.log(Lots.actions.action("register")); // "stock-lot:register"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Lots extends Context.Service<Lots, Service>()("@effect-biz/inventory/Lots/Lots") {}

/** What a provider writes of {@link Lots}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      register: Effect.fn("Lots.register")(function* (raw) {
        const input = yield* validated(Lot.RegisterInput, raw);
        yield* authorize("register", "*");
        return yield* provider.register(input);
      }),
      update: Effect.fn("Lots.update")(function* (id, raw, version) {
        const input = yield* validated(Lot.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      get: Effect.fn("Lots.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Lots.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
      trace: Effect.fn("Lots.trace")(function* (id, direction) {
        yield* authorize("read", id);
        return yield* provider.trace(id, direction);
      }),
    };
  });
