/**
 * The valuation service: what stock is worth, and what changes that without
 * the stock moving.
 *
 * Every move in or out of a company's warehouses is valued as it is posted,
 * by the method the company chose, in its base currency. The entries add up
 * to what the stock is worth, at any moment.
 *
 * | Method | What comes in is worth | What goes out is worth |
 * | --- | --- | --- |
 * | `fifo` | what it cost | what the oldest of it cost |
 * | `average` | what it cost | the average of what there is |
 * | `standard` | its standard cost; the rest is a variance | its standard cost |
 *
 * See {@link Valuations} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import type * as Stock from "./Stock.js";
import * as StockCost from "./StockCost.js";
import type * as ValuationEntry from "./ValuationEntry.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "set-standard", "land", "revalue"] as const;

/** What a caller may do with what stock is worth. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockCost::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-valuation", Verb> = Authorization.catalogue({
  resource: "stock-valuation",
  entityType: StockCost.ENTITY,
  verbs,
});

/** The valuation service's shape. */
export interface Service {
  /**
   * Sets what one of a variant is to cost. Stock that is valued so is worth
   * that from now on, and an entry says what the difference was.
   */
  readonly setStandard: (
    input: StockCost.StandardInput,
  ) => Effect.Effect<StockCost.StockCost, Stock.ChangeError, Parties.CallContext>;
  /**
   * Shares a cost of getting goods here out among what came in with some
   * postings. What of the goods is still there is worth more for it, and the
   * rest is a variance, as is all of it at a standard cost.
   */
  readonly land: (
    input: StockCost.LandInput,
  ) => Effect.Effect<
    ReadonlyArray<ValuationEntry.ValuationEntry>,
    Stock.ChangeError,
    Parties.CallContext
  >;
  /**
   * Values a company's stock another way from now on, and keeps who did it,
   * when and why. Between `fifo` and `average` stock stays worth what it was;
   * going over to `standard` it is worth its standard cost, which every
   * variant that goes over needs first, and an entry says what the difference
   * was.
   *
   * The company's settings change first, then each variant by itself, which
   * is valued the old way until then. When that is interrupted, calling again
   * goes on with the rest. It gives how many went over.
   */
  readonly revalue: (
    input: StockCost.RevalueInput,
  ) => Effect.Effect<number, Stock.ChangeError, Parties.CallContext>;
  /** What a company's stock was worth at a moment, by adding up the entries. */
  readonly report: (
    input: StockCost.ReportInput,
  ) => Effect.Effect<StockCost.Report, Stock.FindError | BizError.NotFound, Parties.CallContext>;
  /** One page of the tenant's entries that match. */
  readonly entries: (
    query: ValuationEntry.ValuationEntryQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<ValuationEntry.ValuationEntry>,
    Stock.FindError,
    Parties.CallContext
  >;
  /** One page of what the tenant's stock is worth now, by variant, with its layers. */
  readonly costs: (
    query: Query.Query<StockCost.StockCost>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockCost.StockCost>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Valuations} service.
 *
 * @example
 * ```ts
 * import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
 *
 * console.log(Valuations.actions.action("revalue")); // "stock-valuation:revalue"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Valuations extends Context.Service<Valuations, Service>()(
  "@effect-biz/inventory/Valuations/Valuations",
) {}

/** What a provider writes of {@link Valuations}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      setStandard: Effect.fn("Valuations.setStandard")(function* (raw) {
        const input = yield* validated(StockCost.StandardInput, raw);
        yield* authorize("set-standard", "*");
        return yield* provider.setStandard(input);
      }),
      land: Effect.fn("Valuations.land")(function* (raw) {
        const input = yield* validated(StockCost.LandInput, raw);
        yield* authorize("land", "*");
        return yield* provider.land(input);
      }),
      revalue: Effect.fn("Valuations.revalue")(function* (raw) {
        const input = yield* validated(StockCost.RevalueInput, raw);
        yield* authorize("revalue", "*");
        return yield* provider.revalue(input);
      }),
      report: Effect.fn("Valuations.report")(function* (raw) {
        const input = yield* validated(StockCost.ReportInput, raw);
        yield* authorize("read", "*");
        return yield* provider.report(input);
      }),
      entries: Effect.fn("Valuations.entries")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.entries(query, request);
      }),
      costs: Effect.fn("Valuations.costs")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.costs(query, request);
      }),
    };
  });
