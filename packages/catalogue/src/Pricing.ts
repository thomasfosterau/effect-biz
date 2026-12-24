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
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Profile from "@thomasfosterau/effect-biz-party/Profile";
import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as CategoryRepository from "./CategoryRepository.js";
import * as DiscountRuleRepository from "./DiscountRuleRepository.js";
import * as Engine from "./internal/pricing.js";
import { reachable, treeIn, unitsIn } from "./internal/reads.js";
import { everyPage, validated } from "./internal/service.js";
import type * as PriceList from "./PriceList.js";
import * as PriceListItemRepository from "./PriceListItemRepository.js";
import * as PriceListRepository from "./PriceListRepository.js";
import * as ProductCosts from "./ProductCosts.js";
import * as ProductRepository from "./ProductRepository.js";
import * as Quote from "./Quote.js";
import * as UnitRepository from "./UnitRepository.js";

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
 * @effect-expect-leaking CurrentPrincipal
 */
export class Pricing extends Context.Service<Pricing, Service>()(
  "@effect-biz-catalogue/Pricing/Pricing",
) {}

const dependencies = Effect.all(
  {
    lists: Effect.service(PriceListRepository.PriceListRepository),
    items: Effect.service(PriceListItemRepository.PriceListItemRepository),
    rules: Effect.service(DiscountRuleRepository.DiscountRuleRepository),
    products: Effect.service(ProductRepository.ProductRepository),
    categories: Effect.service(CategoryRepository.CategoryRepository),
    units: Effect.service(UnitRepository.UnitRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    costs: Effect.service(ProductCosts.ProductCosts),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const serviceOf = (
  {
    lists,
    items,
    rules,
    products,
    categories,
    units,
    parties,
    profiles,
    costs,
    rates,
    authorizer,
  }: Effect.Success<typeof dependencies>,
  { rounding, unitPriceDigits = 4, otherCurrencies = "refuse" }: Settings,
): Service => {
  /** The customer as they are known now, and the group their profile puts them in. */
  const customerOf = Effect.fnUntraced(function* (companyId: Tenancy.CompanyId, id: Party.PartyId) {
    const { id: customerId } = yield* PartyRepository.survivorOf(parties, id);
    const group = yield* profiles.customers.get(Profile.profileIdOf(companyId, customerId)).pipe(
      Effect.map(({ group: known }) => known),
      Effect.catchTag("NotFound", () => Effect.succeed(Option.none<string>())),
    );
    return { customerId, group };
  });

  /** The day's rates from these currencies; one there is no rate for is left out. */
  const ratesFrom = (
    currencies: ReadonlyArray<Currency.CurrencyCode>,
    { currency: to, on }: Quote.Request,
  ) =>
    Effect.map(
      Effect.forEach(
        currencies,
        (from) =>
          rates.rate({ from, to, on }).pipe(
            Effect.map((rate) => Option.some([from, rate] as const)),
            Effect.catchTag("BusinessRuleViolation", () => Effect.succeedNone),
          ),
        { concurrency: 1 },
      ),
      (found) => HashMap.fromIterable(Arr.getSomes(found)),
    );

  /** What the products cost, in the currency of each list that prices by it. */
  const costsFor = (book: Pick<Engine.Book, "lists" | "items" | "products" | "request">) => {
    const byCost = Arr.map(
      Arr.filter(book.items, ({ breaks }) =>
        Arr.some(breaks, ({ pricing }) => P.isTagged(pricing, "CostPlus")),
      ),
      ({ priceListId }) => priceListId,
    );
    const currencies = Arr.dedupe(
      Arr.map(
        Arr.filter(book.lists, ({ id }: PriceList.PriceList) => Arr.contains(byCost, id)),
        ({ currency }) => currency,
      ),
    );
    return Effect.map(
      Effect.forEach(
        currencies,
        (currency) =>
          Effect.map(
            costs.costs({
              variantIds: Arr.fromIterable(HashMap.keys(book.products)),
              currency,
              on: book.request.on,
            }),
            (known) => [currency, known] as const,
          ),
        { concurrency: 1 },
      ),
      HashMap.fromIterable,
    );
  };

  return {
    quote: Effect.fn("Pricing.quote")(function* (raw) {
      const request = yield* validated(Quote.Request, raw);
      yield* Effect.provideService(
        Authorization.authorize(actions.action("quote"), Auth.Entity.ref(ENTITY, "*")),
        Auth.Authorizer.Authorizer,
        authorizer,
      );
      const companyId = yield* Tenancy.currentCompany;
      const customer = yield* Effect.transposeOption(
        Option.map(Option.fromUndefinedOr(request.customerId), (id) => customerOf(companyId, id)),
      );
      const buyer = {
        customerId: Option.map(customer, ({ customerId }) => customerId),
        group: Option.orElse(Option.fromUndefinedOr(request.group), () =>
          Option.flatMap(customer, ({ group }) => group),
        ),
        channel: Option.fromUndefinedOr(request.channel),
      };
      const [allLists, allRules] = yield* Effect.all(
        [
          everyPage((page) => lists.find({ eq: { companyId } }, page)),
          everyPage((page) => rules.find({ eq: { companyId } }, page)),
        ],
        { concurrency: 1 },
      ).pipe(Effect.catchTag("ValidationError", Effect.die));
      const tree = yield* treeIn(categories);
      const found = yield* reachable(
        products,
        Arr.map(request.lines, ({ variantId }) => variantId),
      );
      const holding = Engine.listsFor({ request, buyer, lists: allLists });
      const listIds = Arr.dedupe(
        Arr.flatMap(holding, ({ list }) => Engine.withBases(allLists, list)),
      );
      const held = yield* everyPage((page) =>
        items.find(
          { in: { priceListId: listIds, targetId: Engine.everyTarget(tree, found) } },
          page,
        ),
      ).pipe(Effect.catchTag("ValidationError", Effect.die));
      const book: Engine.Book = {
        request,
        buyer,
        units: yield* unitsIn(units),
        tree,
        products: found,
        lists: allLists,
        items: held,
        rules: allRules,
        costs: yield* costsFor({ request, lists: allLists, items: held, products: found }),
        rates: HashMap.empty(),
        digits: { mode: rounding, unitPrice: unitPriceDigits },
      };
      const quoted = Engine.quoteOf(book);
      const others = Arr.filter(
        Arr.dedupe(Arr.map(holding, ({ list }) => list.currency)),
        (currency) => currency !== request.currency,
      );
      // Rates are asked for only once a price is wanting without them.
      return Result.isFailure(quoted) &&
        quoted.failure.code === "catalogue.no-price" &&
        otherCurrencies === "convert" &&
        Arr.isReadonlyArrayNonEmpty(others)
        ? yield* Effect.fromResult(
            Engine.quoteOf({ ...book, rates: yield* ratesFrom(others, request) }),
          )
        : yield* Effect.fromResult(quoted);
    }),
  };
};

/**
 * The {@link Pricing} service, with a business's {@link Settings}.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Result } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
 * import * as CategoryRepository from "@thomasfosterau/effect-biz-catalogue/CategoryRepository";
 * import * as DiscountRuleRepository from "@thomasfosterau/effect-biz-catalogue/DiscountRuleRepository";
 * import * as PriceListItemRepository from "@thomasfosterau/effect-biz-catalogue/PriceListItemRepository";
 * import * as PriceListRepository from "@thomasfosterau/effect-biz-catalogue/PriceListRepository";
 * import * as Pricing from "@thomasfosterau/effect-biz-catalogue/Pricing";
 * import * as Product from "@thomasfosterau/effect-biz-catalogue/Product";
 * import * as ProductCosts from "@thomasfosterau/effect-biz-catalogue/ProductCosts";
 * import * as ProductRepository from "@thomasfosterau/effect-biz-catalogue/ProductRepository";
 * import * as UnitRepository from "@thomasfosterau/effect-biz-catalogue/UnitRepository";
 *
 * const program = Effect.gen(function* () {
 *   const pricing = yield* Pricing.Pricing;
 *   const quoted = yield* Effect.result(
 *     pricing.quote({
 *       currency: Currency.make("AUD"),
 *       on: CalendarDate.CalendarDate.make("2026-03-01"),
 *       lines: [
 *         {
 *           variantId: Product.VariantId.make("0190a6e4-1c2d-7abc-8def-000000000001"),
 *           quantity: new Quantity.Quantity({
 *             amount: Decimal.one,
 *             unit: Quantity.UnitCode.make("EA"),
 *           }),
 *         },
 *       ],
 *     }),
 *   );
 *   return Result.isFailure(quoted) ? quoted.failure.message : quoted.success.lines.length;
 * });
 *
 * const layer = Pricing.layer({ rounding: "half-from-zero" }).pipe(
 *   Layer.provide([
 *     PriceListRepository.layerMemory,
 *     PriceListItemRepository.layerMemory,
 *     DiscountRuleRepository.layerMemory,
 *     ProductRepository.layerMemory,
 *     CategoryRepository.layerMemory,
 *     UnitRepository.layerMemory,
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     ProductCosts.layerNone,
 *     ExchangeRate.layer([]),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // "catalogue.unknown-variant: There is no such variant"
 * ```
 */
export const layer = (
  settings: Settings,
): Layer.Layer<Pricing, never, Effect.Services<typeof dependencies>> =>
  Layer.effect(
    Pricing,
    Effect.map(dependencies, (known) => serviceOf(known, settings)),
  );
