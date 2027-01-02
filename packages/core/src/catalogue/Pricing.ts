/**
 * The pricing service: what a customer pays for something, in a quantity, on
 * a day, and why.
 *
 * The price of a line is from the first price list that holds for the buyer
 * and has one for it. Lists in the currency asked for come first; then those
 * that name the customer, their group, and everyone; of two alike, one for
 * the channel, then the lowest priority. Discount rules come off each line,
 * then off the order.
 *
 * It stores nothing: an order keeps the quote it was given.
 *
 * See {@link Pricing} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { authorizing, validated } from "../internal/service.js";
import * as Quote from "./Quote.js";

/** The kind of entity a policy on pricing names. */
export const ENTITY = "Pricing";

/** The action this service authorises, on `Pricing::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"pricing", "quote"> = Authorization.catalogue({
  resource: "pricing",
  entityType: ENTITY,
  verbs: ["quote"],
});

/** How a business prices. */
export interface Settings {
  /** How prices and discounts are rounded. */
  readonly rounding: Rounding.RoundingMode;
  /** The fraction digits of a unit price: 4 by default, and never fewer than its currency has. A line's total has the currency's own. */
  readonly unitPriceDigits?: number;
  /**
   * What to do when no list in the currency asked for has a price: refuse
   * (the default), or convert one from a list in another currency at the
   * day's rate.
   */
  readonly otherCurrencies?: "refuse" | "convert";
}

/** What asking for a price fails with. */
export type QuoteError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation;

/** The pricing service's shape. */
export interface Service {
  /**
   * Prices some lines together for a customer, on a day. All of it is
   * refused when any line can't be priced: `catalogue.no-price`,
   * `catalogue.not-sellable`, `catalogue.unknown-variant`; or when some
   * prices include tax and others do not, `catalogue.mixed-tax`. Tax itself
   * is not worked out. It asks for `pricing:quote`, and nothing more: it
   * reads the customer's group on its own authority.
   */
  readonly quote: (
    request: Quote.Request,
  ) => Effect.Effect<Quote.Quote, QuoteError, Parties.CallContext | Tenancy.CompanyContext>;
}

/**
 * The pricing service.
 *
 * @example
 * ```ts
 * import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
 *
 * console.log(Pricing.actions.action("quote")); // "pricing:quote"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Pricing extends Context.Service<Pricing, Service>()(
  "@effect-biz/catalogue/Pricing/Pricing",
) {}

/** What a provider writes of {@link Pricing}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      quote: Effect.fn("Pricing.quote")(function* (raw) {
        const request = yield* validated(Quote.Request, raw);
        yield* authorize("quote", "*");
        return yield* provider.quote(request);
      }),
    };
  });
