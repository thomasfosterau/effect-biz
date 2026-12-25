# Price lists and pricing

`Pricing.quote` answers what a buyer pays for some lines on a day, and why. It works from the company's price lists and discount rules, and stores nothing: an order keeps the quote it was given.

## Price lists (`./PriceList`, `./PriceLists`, `./PriceListItems`)

A list has a currency, says whether its prices include tax, and holds between two days. Its audience is some customers, some customer groups or some channels, or everyone. Each item prices a variant, a product or a category in one unit, with a price from each quantity up:

| Price      | What it is                                                                  |
| ---------- | --------------------------------------------------------------------------- |
| `Fixed`    | An amount.                                                                  |
| `CostPlus` | So many per cent more than the product costs, by the host's `ProductCosts`. |
| `OffBase`  | So many per cent less than on the list this one is based on.                |

A list with a `base` has that list's prices too, adjusted by a percentage, for whatever it has no item for.

## Which price wins

The first list that holds, and has a price for the line, gives it:

1. lists in the currency asked for;
2. then those that name the customer, then those for their group, then those for everyone;
3. then those for the channel bought on;
4. then the lowest `priority`.

On a list, an item for the variant wins over one for its product, and that over one for the nearest category. An item in the unit bought wins over one in another. An item whose lowest quantity is more than is bought does not count.

The group is the one in the customer's profile (`./Profile` in the party module), unless the request names one.

## Discount rules (`./DiscountRule`, `./DiscountRules`)

A rule takes a percentage, an amount, or "buy so many, get so many" off a line, or a percentage or an amount off an order. It can be for some products or categories, for an audience, between two days, and from a quantity or an amount spent. It can have a cap.

- Lines' rules come first, then the order's. An order's discount is shared over the lines it is for, so the lines always add up.
- The lowest `priority` comes off first, and each comes off what is left.
- A rule that does not stack (`isStackable: false`) applies only when no other has.

## A quote

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as AttributeRepository from "@thomasfosterau/effect-biz/catalogue/AttributeRepository";
import * as CategoryRepository from "@thomasfosterau/effect-biz/catalogue/CategoryRepository";
import * as DiscountRuleRepository from "@thomasfosterau/effect-biz/catalogue/DiscountRuleRepository";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as PriceListItemRepository from "@thomasfosterau/effect-biz/catalogue/PriceListItemRepository";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceListRepository from "@thomasfosterau/effect-biz/catalogue/PriceListRepository";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";

const EA = Quantity.UnitCode.make("EA");
const AUD = Currency.make("AUD");
const aud = (amount: string) => Money.make(Decimal.make(amount), AUD);
const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });

const program = Effect.gen(function* () {
  const products = yield* Products.Products;
  const lists = yield* PriceLists.PriceLists;
  const items = yield* PriceListItems.PriceListItems;
  const rules = yield* DiscountRules.DiscountRules;
  const pricing = yield* Pricing.Pricing;

  const mug = yield* products.create({ name: "Mug", kind: "stocked", baseUnit: EA });
  yield* products.activate(mug.id);

  const retail = yield* lists.create({ name: "Retail", currency: AUD, isTaxInclusive: false });
  yield* items.create({
    priceListId: retail.id,
    targetKind: "product",
    targetId: mug.id,
    unit: EA,
    breaks: [
      { from: Decimal.make("0"), pricing: { _tag: "Fixed", price: aud("10") } },
      { from: Decimal.make("10"), pricing: { _tag: "Fixed", price: aud("9") } },
    ],
  });
  yield* rules.create({
    name: "Winter sale",
    level: "line",
    effect: { _tag: "Percentage", percentage: percent("20") },
    isStackable: true,
  });

  const { lines } = yield* pricing.quote({
    currency: AUD,
    on: CalendarDate.CalendarDate.make("2026-07-15"),
    lines: [
      {
        variantId: mug.variants[0].id,
        quantity: new Quantity.Quantity({ amount: Decimal.make("12"), unit: EA }),
      },
    ],
  });
  return lines.map(Quote.explain).join("\n");
});

const layer = Pricing.layer({ rounding: "half-from-zero" }).pipe(
  Layer.provideMerge(PriceListItems.layer),
  Layer.provideMerge(Layer.mergeAll(Products.layer, PriceLists.layer, DiscountRules.layer)),
  Layer.provide([
    PriceListRepository.layerMemory,
    PriceListItemRepository.layerMemory,
    DiscountRuleRepository.layerMemory,
    ProductRepository.layerMemory,
    CategoryRepository.layerMemory,
    AttributeRepository.layerMemory,
    UnitRepository.layerMemory,
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
  ]),
  Layer.provide([
    ProductCosts.layerNone,
    ExchangeRate.layer([]),
    InventoryUsage.layerNone,
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    UnitOfWork.layerMemory,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log);
// Retail is for everyone
// Retail: 9 AUD a EA, for 10 EA or more
// Winter sale: 20% off, which is 21.6 AUD
```

- **Every line says why** it costs what it does, as `steps`, and `Quote.explain` writes them out. The steps can name a cost, a markup or a list a customer should not know of, so show them to staff only.
- **You choose the rounding.** `Pricing.layer` needs one. A unit price has four decimal places unless you say otherwise, and a line's total has its currency's own.
- **Lines that include tax and lines that do not are never in one quote** (`catalogue.mixed-tax`). Give `isTaxInclusive` to look at only one sort of list.
- **Another currency.** By default a line with no price in the currency asked for is refused (`catalogue.no-price`). With `otherCurrencies: "convert"`, it is converted from another list at the day's rate, from the host's [`ExchangeRates`](../core/exact-numbers.md#exchange-rates).
- **It reads the database as often for 100 lines as for one.** A quote takes up to 500.

## What the host gives

- `ProductCosts`: what a product costs. `ProductCosts.layerSuppliers` takes it from the [supplier](suppliers.md) to turn to first; `ProductCosts.layerNone` has none.
- `ExchangeRates`: `ExchangeRate.layer([])` when there is one currency, or the rates kept by [exchange rates](../exchange-rates/README.md).
- `AudienceSubscriber.repointMerged`, on the host's dispatcher: it names the survivor in the lists and rules for customers that were merged.
