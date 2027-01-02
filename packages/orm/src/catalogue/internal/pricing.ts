/** What `Pricing` does, over the stores. */

import { partiesAs, profilesAs } from "../../party/internal/reading.js";
import { catalogueLookUp } from "./lookUp.js";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as ConfiguredPrices from "@thomasfosterau/effect-biz/catalogue/ConfiguredPrices";
import * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import { Engine } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import { reachable, treeIn, unitsIn } from "./reads.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    lists: CatalogueStores.from("priceLists"),
    items: CatalogueStores.from("priceListItems"),
    rules: CatalogueStores.from("discountRules"),
    products: CatalogueStores.from("products"),
    categories: CatalogueStores.from("categories"),
    units: CatalogueStores.from("units"),
    parties: partiesAs(catalogueLookUp),
    profiles: profilesAs(catalogueLookUp),
    costs: Effect.service(ProductCosts.ProductCosts),
    rates: Effect.service(ExchangeRate.ExchangeRates),
    configured: ConfiguredPrices.ConfiguredPrices,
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
    configured,
  }: Effect.Success<typeof dependencies>,
  { rounding, unitPriceDigits = 4, otherCurrencies = "refuse" }: Pricing.Settings,
): Pricing.Implementation => {
  /** The customer as they are known now, and the group their profile puts them in. */
  const customerOf = Effect.fnUntraced(function* (companyId: Tenancy.CompanyId, id: Party.PartyId) {
    const { id: customerId } = yield* parties.get(id);
    const profile = yield* profiles.customerOf(companyId, customerId);

    return { customerId, group: Option.flatMap(profile, ({ group }) => group) };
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
      (found) => HashMap.fromIterable(Array.getSomes(found)),
    );

  /** What the products cost, in the currency of each list that prices by it. */
  const costsFor = (book: Pick<Engine.Book, "lists" | "items" | "products" | "request">) => {
    const byCost = Array.map(
      Array.filter(book.items, ({ breaks }) =>
        Array.some(breaks, ({ pricing }) => Predicate.isTagged(pricing, "CostPlus")),
      ),
      ({ priceListId }) => priceListId,
    );
    const currencies = Array.dedupe(
      Array.map(
        Array.filter(book.lists, ({ id }: PriceList.PriceList) => Array.contains(byCost, id)),
        ({ currency }) => currency,
      ),
    );
    return Effect.map(
      Effect.forEach(
        currencies,
        (currency) =>
          Effect.map(
            costs.costs({
              variantIds: Array.fromIterable(HashMap.keys(book.products)),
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

  /** What the options of the configured ones among these add to their price. */
  const additionsFor = (found: Engine.Book["products"]) => {
    const variantIds = Array.filter(Array.fromIterable(HashMap.entries(found)), ([id, product]) =>
      Option.exists(Product.variantOf(product, id), ({ configuration }) =>
        Option.isSome(configuration),
      ),
    );
    return Array.isReadonlyArrayNonEmpty(variantIds)
      ? configured.additions(Array.map(variantIds, ([id]) => id))
      : Effect.succeed(HashMap.empty());
  };

  return {
    quote: Effect.fnUntraced(function* (request) {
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
        Array.map(request.lines, ({ variantId }) => variantId),
      );
      const holding = Engine.listsFor({ request, buyer, lists: allLists });
      const listIds = Array.dedupe(
        Array.flatMap(holding, ({ list }) => Engine.withBases(allLists, list)),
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
        additions: yield* additionsFor(found),
        rates: HashMap.empty(),
        digits: { mode: rounding, unitPrice: unitPriceDigits },
      };

      const quoted = Engine.quoteOf(book);
      const others = Array.filter(
        Array.dedupe(Array.map(holding, ({ list }) => list.currency)),
        (currency) => currency !== request.currency,
      );
      // Rates are asked for only once a price is wanting without them.
      return Result.isFailure(quoted) &&
        quoted.failure.code === "catalogue.no-price" &&
        otherCurrencies === "convert" &&
        Array.isReadonlyArrayNonEmpty(others)
        ? yield* Effect.fromResult(
            Engine.quoteOf({ ...book, rates: yield* ratesFrom(others, request) }),
          )
        : yield* Effect.fromResult(quoted);
    }),
  };
};

/** What `Pricing` calls. */
export const pricing = (settings: Pricing.Settings) =>
  Effect.map(dependencies, (known) => serviceOf(known, settings));
