/**
 * The stock service: the ledger of moves, and what they come to.
 *
 * Moves are posted together or not at all, and the levels change with them.
 * What arrives where orders are picked from is set aside at once for those
 * that wait for it. Two callers who take the last of something at the same
 * time never both get it: the second runs again, and finds it gone.
 *
 * See {@link Stock} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as StockLevel from "./StockLevel.js";
import * as StockMove from "./StockMove.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "post", "open", "reverse", "withdraw"] as const;

/** What a caller may do with stock. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `StockMove::"*"`, for the host's
 * `AuthorizationModel`. `stock:withdraw` is of `Withdrawals`, for the system
 * principals of other modules.
 */
export const actions: Authorization.Catalogue<"stock", Verb> = Authorization.catalogue({
  resource: "stock",
  entityType: StockMove.ENTITY,
  verbs,
});

/** What a command that changes stock fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** What a read of stock fails with. */
export type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** The stock service's shape. */
export interface Service {
  /**
   * Posts moves. A lot or serial number is needed of what is told apart by
   * one, and refused of what is not. More than is there, or than is not set
   * aside, is refused unless the company allows it.
   *
   * What a line says was promised to a work order, or expected of it, must be
   * of the one that the posting is for, and of the same variant and warehouse
   * (`inventory.unknown-reservation`, `inventory.unknown-incoming`).
   */
  readonly post: (
    input: StockMove.PostInput,
  ) => Effect.Effect<StockMove.Posting, ChangeError, Parties.CallContext>;
  /**
   * Posts what a company had when it began to keep its stock here, at the
   * start of a day that is not to come (`inventory.opening-to-come`). It is
   * worth what each line says, by every method: a standard cost that is unset
   * becomes the line's, and one that says otherwise is refused
   * (`inventory.other-standard-cost`). So is a variant that has moved
   * (`inventory.stock-moved`), which an adjustment or a stocktake puts right.
   */
  readonly open: (
    input: StockMove.OpenInput,
  ) => Effect.Effect<StockMove.Posting, ChangeError, Parties.CallContext>;
  /**
   * Takes back all the moves of a posting, once, by moves the other way. What
   * had left comes back at what it was worth. What a receipt, a shipment or
   * another document posted is not taken back here.
   */
  readonly reverse: (
    input: StockMove.ReverseInput,
  ) => Effect.Effect<StockMove.Posting, ChangeError, Parties.CallContext>;
  /** One page of the tenant's moves that match: the history of a variant, a lot or a location. */
  readonly moves: (
    query: StockMove.StockMoveQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockMove.StockMove>, FindError, Parties.CallContext>;
  /** One page of the tenant's levels that match: what is in a location, or where something is. */
  readonly levels: (
    query: StockLevel.StockLevelQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockLevel.StockLevel>, FindError, Parties.CallContext>;
  /** What each warehouse has of some variants, where it has, expects or owes any. */
  readonly availability: (
    input: StockLevel.AvailabilityInput,
  ) => Effect.Effect<ReadonlyArray<StockLevel.Availability>, FindError, Parties.CallContext>;
  /** What there was of some variants at a moment, by adding up the ledger. */
  readonly asOf: (
    input: StockLevel.AsOfInput,
  ) => Effect.Effect<ReadonlyArray<StockLevel.Held>, FindError, Parties.CallContext>;
}

/**
 * The {@link Stock} service.
 *
 * @example
 * ```ts
 * import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
 *
 * console.log(Stock.actions.action("post")); // "stock:post"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Stock extends Context.Service<Stock, Service>()("@effect-biz/inventory/Stock/Stock") {}

/** What a provider writes of {@link Stock}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      post: Effect.fn("Stock.post")(function* (raw) {
        const input = yield* validated(StockMove.PostInput, raw);
        yield* authorize("post", "*");
        return yield* provider.post(input);
      }),
      open: Effect.fn("Stock.open")(function* (raw) {
        const input = yield* validated(StockMove.OpenInput, raw);
        yield* authorize("open", "*");
        return yield* provider.open(input);
      }),
      reverse: Effect.fn("Stock.reverse")(function* (raw) {
        const input = yield* validated(StockMove.ReverseInput, raw);
        yield* authorize("reverse", "*");
        return yield* provider.reverse(input);
      }),
      moves: Effect.fn("Stock.moves")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.moves(query, request);
      }),
      levels: Effect.fn("Stock.levels")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.levels(query, request);
      }),
      availability: Effect.fn("Stock.availability")(function* (raw) {
        const input = yield* validated(StockLevel.AvailabilityInput, raw);
        yield* authorize("read", "*");
        return yield* provider.availability(input);
      }),
      asOf: Effect.fn("Stock.asOf")(function* (raw) {
        const input = yield* validated(StockLevel.AsOfInput, raw);
        yield* authorize("read", "*");
        return yield* provider.asOf(input);
      }),
    };
  });
