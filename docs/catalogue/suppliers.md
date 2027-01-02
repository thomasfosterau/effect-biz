# Suppliers' terms

What each supplier calls a variant, how they sell it, and what they charge (`./SupplierProduct`, `./SupplierProducts`). A supplier is a [party](../party/parties.md).

A supplier may have several terms for one variant, such as one by the box and one by the pallet. Each has the supplier's own SKU, the unit they sell in and how many of the base unit it holds, a minimum quantity, a multiple, a lead time, and prices by quantity and by date.

`offers` answers what to order, and from whom. It rounds up to each supplier's minimum and multiple, and puts the supplier to turn to first at the head: the preferred one, then the lowest `priority`.

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";

const unit = (code: string) => Quantity.UnitCode.make(code);
const AUD = Currency.make("AUD");

export const program = Effect.gen(function* () {
  const products = yield* Products.Products;
  const terms = yield* SupplierProducts.SupplierProducts;
  const parties = yield* Parties.Parties;

  const mug = yield* products.create({ name: "Mug", kind: "stocked", baseUnit: unit("EA") });
  yield* products.activate(mug.id);
  const [{ id: variantId }] = mug.variants;
  const details = new Party.Organisation({ legalName: "Acme Pottery", tradingNames: [] });
  const acme = yield* parties.create({ details, roles: ["supplier"] });

  yield* terms.create({
    supplierId: acme.id,
    variantId,
    unit: unit("XBX"), // a box
    contents: Decimal.make("12"),
    prices: [{ price: Money.make(Decimal.make("48"), AUD), validity: {} }],
  });

  const offers = yield* terms.offers({
    variantId,
    quantity: new Quantity.Quantity({ amount: Decimal.make("30"), unit: unit("EA") }),
    currency: AUD,
    on: CalendarDate.CalendarDate.make("2026-07-15"),
  });
  return offers.map(
    ({ quantity, total }) =>
      `${BigDecimal.format(quantity.amount)} ${quantity.unit} for ${BigDecimal.format(total.amount)}`,
  );
});

console.log(Effect.isEffect(program)); // true
```

Run, it gives `["3 XBX for 144"]`: 30 mugs take three boxes of twelve.

- **Without a price that holds on the day**, an offer uses the last price paid (`lastPrice`) and says so (`isLastPrice`).
- **A total is exact.** Round it to the currency's digits on the order.

## What the host runs

A provider brings two subscribers for the host's [`Dispatcher`](../core/events.md) ([effect-biz-orm's](../orm/catalogue.md#subscribers)): one names the survivor in the terms of suppliers that were merged, and one archives the terms of a product that is discontinued.
