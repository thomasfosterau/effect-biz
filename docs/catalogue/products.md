# Products and kits

A product is something a business sells, buys, makes or does. It comes in one or more variants, and it is a variant that is ordered, stocked and priced.

## Products (`./Product`, `./Products`)

A product has a kind (`stocked`, `consumable`, `service` or `kit`), a base unit that its stock is counted in, the other [units](units.md) it comes in, how its stock is told apart (by lot or by serial number), tax and account categories, translations, and the host's own [extension fields](../core/extensions.md).

It starts as a draft, unless `create` is given `isActive`. `activate` puts it on sale, and `discontinue` ends it: nothing more is bought, and what is left may be sold.

### Variants

Say what the variants differ in with `axes`, each an attribute (`./Attributes`) with some of its values. There is a variant for every combination, with a SKU made from `skuPrefix` and the values' codes.

```ts
import { Effect, Option } from "effect";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";

export const program = Effect.gen(function* () {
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

console.log(Effect.isEffect(program)); // true
```

Run, it gives `["TEE-S", "TEE-L"]`.

- **A variant is never removed**, because orders and stock name it. One that is no longer a combination is retired.
- **A SKU and a barcode belong to one product alone**, in any case (`AlreadyExists`). A barcode of the kind `gtin` has its check digit checked, and it can be on a pack rather than on one item.
- **The base unit and the tracking are fixed once there is stock** (`catalogue.stock-exists`). The host answers that with the `InventoryUsage` port, or with `InventoryUsage.layerNone` when it keeps no stock.
- **Categories** (`./Categories`) are a tree. `find({ within })` lists a category and everything beneath it.

## Configured variants

`addConfigured` adds a variant that was made up for a customer, such as a desk 1200 mm wide with an oak top. It has no options of the product's axes; its `configuration` says what it is in words, and a quotation or an order puts those after the product's name. Generating the product's combinations leaves it as it is. A kit has none (`catalogue.configured-kit`), and a product has at most 1000 variants in all.

What it costs is its product's price and [what its options add](pricing.md#configured-products).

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
