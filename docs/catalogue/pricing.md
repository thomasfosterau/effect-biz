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

## Configured products

A variant that was [configured](products.md#configured-variants) costs what its product does, and what each of its options adds to one of the product's base unit. The host's `ConfiguredPrices` says what they add.

- A list's adjustment and every discount are taken off the price with its options.
- An option needs an amount in the currency of a list for that list to price it.
- A price for the variant itself is for all of it, and so are `CostPlus` and `OffBase`: no option is added to them.
- A configuration that `ConfiguredPrices` does not know is refused (`catalogue.unknown-configuration`), and so is one whose options take off more than its price (`catalogue.negative-price`).

Give a line its `additions` to price a configuration before there is a variant of it. Its `variantId` is then any variant of the product.

## Discount rules (`./DiscountRule`, `./DiscountRules`)

A rule takes a percentage, an amount, or "buy so many, get so many" off a line, or a percentage or an amount off an order. It can be for some products or categories, for an audience, between two days, and from a quantity or an amount spent. It can have a cap.

- Lines' rules come first, then the order's. An order's discount is shared over the lines it is for, so the lines always add up.
- The lowest `priority` comes off first, and each comes off what is left.
- A rule that does not stack (`isStackable: false`) applies only when no other has.

## A quote

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Quote from "@thomasfosterau/effect-biz/catalogue/Quote";

const EA = Quantity.UnitCode.make("EA");
const AUD = Currency.make("AUD");
const aud = (amount: string) => Money.make(Decimal.make(amount), AUD);
const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });

export const program = Effect.gen(function* () {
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

console.log(Effect.isEffect(program)); // true
```

Run, it gives why the mugs cost what they do ([effect-biz-orm's guide](../orm/catalogue.md#example) runs it):

```text
Retail is for everyone
Retail: 9 AUD a EA, for 10 EA or more
Winter sale: 20% off, which is 21.6 AUD
```

- **Every line says why** it costs what it does, as `steps`, and `Quote.explain` writes them out. The steps can name a cost, a markup or a list a customer should not know of, so show them to staff only.
- **You choose the rounding.** A provider takes it as `Pricing.Settings`. A unit price has four decimal places unless you say otherwise, and a line's total has its currency's own.
- **Lines that include tax and lines that do not are never in one quote** (`catalogue.mixed-tax`). Give `isTaxInclusive` to look at only one sort of list.
- **Another currency.** By default a line with no price in the currency asked for is refused (`catalogue.no-price`). With `otherCurrencies: "convert"`, it is converted from another list at the day's rate, from the host's [`ExchangeRates`](../core/exact-numbers.md#exchange-rates).
- **It reads the database as often for 100 lines as for one.** A quote takes up to 500.

## What the host gives

- `ProductCosts`: what a product costs. effect-biz-orm's `SupplierCosts.layer` takes it from the [supplier](suppliers.md) to turn to first; `ProductCosts.layerNone` has none.
- `ConfiguredPrices`, when products are configured: what the options of a configured variant add to its price. Without one, no configured variant has a price unless a list names it.
- `ExchangeRates`: `ExchangeRate.layer([])` when there is one currency, or the rates kept by [exchange rates](../exchange-rates/README.md).
- Subscribers, on its dispatcher: a provider brings one that names the survivor in the lists and rules for customers that were merged.
