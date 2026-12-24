# Products and kits

A product is something a business sells, buys, makes or does. It comes in one or more variants, and it is a variant that is ordered, stocked and priced.

## Products (`./Product`, `./Products`)

A product has a kind (`stocked`, `consumable`, `service` or `kit`), a base unit that its stock is counted in, the other [units](units.md) it comes in, how its stock is told apart (by lot or by serial number), tax and account categories, translations, and the host's own [extension fields](../core/extensions.md).

It starts as a draft. `activate` puts it on sale, and `discontinue` ends it: nothing more is bought, and what is left may be sold.

### Variants

Say what the variants differ in with `axes`, each an attribute (`./Attributes`) with some of its values. There is a variant for every combination, with a SKU made from `skuPrefix` and the values' codes.

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as AttributeRepository from "@thomasfosterau/effect-biz/catalogue/AttributeRepository";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as CategoryRepository from "@thomasfosterau/effect-biz/catalogue/CategoryRepository";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";

const program = Effect.gen(function* () {
  const attributes = yield* Attributes.Attributes;
  const products = yield* Products.Products;
  const size = yield* attributes.create({
    name: "Size",
    values: [
      { code: "S", name: "Small" },
      { code: "L", name: "Large" },
    ],
  });
  const tee = yield* products.create({
    name: "T-shirt",
    kind: "stocked",
    baseUnit: Quantity.UnitCode.make("EA"),
    axes: [{ attributeId: size.id, values: ["S"] }],
    skuPrefix: "TEE",
  });
  // The small keeps its id, and there is now a large too.
  yield* products.generateVariants(tee.id, {
    axes: [{ attributeId: size.id, values: ["S", "L"] }],
    skuPrefix: "TEE",
  });
  yield* products.activate(tee.id);
  const { items } = yield* products.find({ skus: ["tee-l"] });
  return items.flatMap(({ variants }) =>
    variants.map(({ sku }) => Option.getOrElse(sku, () => "")),
  );
});

const layer = Layer.merge(Products.layer, Attributes.layer).pipe(
  Layer.provide([
    ProductRepository.layerMemory,
    CategoryRepository.layerMemory,
    AttributeRepository.layerMemory,
    UnitRepository.layerMemory,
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
).then(console.log); // ["TEE-S", "TEE-L"]
```

- **A variant is never removed**, because orders and stock name it. One that is no longer a combination is retired.
- **A SKU and a barcode belong to one product alone**, in any case (`AlreadyExists`). A barcode of the kind `gtin` has its check digit checked, and it can be on a pack rather than on one item.
- **The base unit and the tracking are fixed once there is stock** (`catalogue.stock-exists`). The host answers that with the `InventoryUsage` port, or with `InventoryUsage.layerNone` when it keeps no stock.
- **Categories** (`./Categories`) are a tree. `find({ within })` lists a category and everything beneath it.

## Kits (`./Kit`, `./Kits`)

A kit is sold as one line and picked as several. Each of its components is one variant, or a choice of several (`choices`), and a component can be a kit itself.

| Call | What it does |
| --- | --- |
| `Kits.explode` | Gives what to pick for some of a kit, in each product's base unit. Every component is resolved down to what is stocked. |
| `Kits.available` | Gives how many whole kits the free stock makes. It is nothing when no component is stocked. |

Where a component has several choices, name one in `selections` (`catalogue.choice-required`). A kit cannot be part of itself (`catalogue.kit-cycle`).

A kit is [priced](pricing.md) as any product is (`Listed`), or from its components less a percentage (`Components`).

## Not here yet

Product images wait for attachments. Stock is kept by the [inventory module](../inventory/README.md).
