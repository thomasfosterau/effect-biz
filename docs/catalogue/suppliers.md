# Suppliers' terms

What each supplier calls a variant, how they sell it, and what they charge (`./SupplierProduct`, `./SupplierProducts`). A supplier is a [party](../party/parties.md).

A supplier may have several terms for one variant, such as one by the box and one by the pallet. Each has the supplier's own SKU, the unit they sell in and how many of the base unit it holds, a minimum quantity, a multiple, a lead time, and prices by quantity and by date.

`offers` answers what to order, and from whom. It rounds up to each supplier's minimum and multiple, and puts the supplier to turn to first at the head: the preferred one, then the lowest `priority`.

```ts
import { BigDecimal, Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as AttributeRepository from "@thomasfosterau/effect-biz/catalogue/AttributeRepository";
import * as CategoryRepository from "@thomasfosterau/effect-biz/catalogue/CategoryRepository";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProductRepository from "@thomasfosterau/effect-biz/catalogue/SupplierProductRepository";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";

const unit = (code: string) => Quantity.UnitCode.make(code);
const AUD = Currency.make("AUD");

const program = Effect.gen(function* () {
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

const layer = SupplierProducts.layer.pipe(
  Layer.provideMerge(Layer.merge(Products.layer, Parties.layer)),
  Layer.provide([
    SupplierProductRepository.layerMemory,
    ProductRepository.layerMemory,
    CategoryRepository.layerMemory,
    AttributeRepository.layerMemory,
    UnitRepository.layerMemory,
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    InventoryUsage.layerNone,
    Extension.layerEmpty,
    Localisation.layerDefault,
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
).then(console.log); // ["3 XBX for 144"]
```

- **Without a price that holds on the day**, an offer uses the last price paid (`lastPrice`) and says so (`isLastPrice`).
- **A total is exact.** Round it to the currency's digits on the order.

## What the host runs

- `SupplierProductSubscriber.repointMerged` names the survivor in the terms of suppliers that were merged.
- `SupplierProductSubscriber.archiveDiscontinued` archives the terms of a product that is discontinued.
