# Configurator

Products that are made to order: what can be chosen about one, the rules between choices, and the price, the bill of materials and the routing that they come to.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import type * as Formula from "@thomasfosterau/effect-biz/configurator/Formula";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

const metres = Quantity.UnitCode.make("MTK");

// A desk of any width, whose top costs 200 a square metre when it is oak.
export const configureDesk = Effect.fnUntraced(function* (
  desk: Product.ProductId,
  oak: Product.VariantId,
) {
  const products = yield* ConfigurableProducts.ConfigurableProducts;
  const configurator = yield* Configurator.Configurator;
  const area: Formula.Formula = {
    _tag: "Product",
    of: [
      { _tag: "Input", group: "width" },
      { _tag: "Value", value: Decimal.make("0.0008") }, // 800 mm deep, in square metres
    ],
  };
  yield* products.create({
    productId: desk,
    groups: [
      {
        _tag: "Number",
        code: "width",
        name: "Width",
        unit: "mm",
        minimum: Decimal.make("900"),
        maximum: Decimal.make("2400"),
        step: Decimal.make("100"),
      },
      {
        _tag: "Options",
        code: "top",
        name: "Top",
        isRequired: true,
        options: [
          {
            code: "oak",
            name: "Oak",
            effects: {
              prices: [
                { amounts: [Money.make(Decimal.make("200"), Currency.make("AUD"))], times: area },
              ],
              components: [{ variantId: oak, quantity: area, unit: metres }],
            },
          },
          { code: "none", name: "No top" },
        ],
      },
    ],
    rules: [
      {
        _tag: "Limits",
        when: { _tag: "Chosen", group: "top", option: "oak" },
        group: "width",
        maximum: { _tag: "Value", value: Decimal.make("2000") },
        reason: "Oak comes no wider than 2 m",
      },
    ],
  });

  const wide = { group: "width", value: Decimal.make("2400") };
  const oakTop = { group: "top", options: ["oak"] };
  const { problems } = yield* configurator.check({ productId: desk, choices: [wide, oakTop] });
  const { configuration } = yield* configurator.configure({
    productId: desk,
    choices: [{ ...wide, value: Decimal.make("1500") }, oakTop],
  });

  return [...problems.map(({ reason }) => reason), configuration.description].join("; ");
});

console.log(typeof configureDesk); // "function"
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/configurator.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## What can be chosen

A `ConfigurableProduct` is how one company configures one product of the catalogue. It has groups, each with a `code` that never changes its meaning:

- **`Options`**: one of them is chosen, or any number with `isMultiple`. `isRequired` has at least one chosen. `isDefault` marks what is chosen when nobody chose.
- **`Number`**: a width, say, from a `minimum` to a `maximum` in whole `step`s. It is the minimum unless there is a `default`.

### What a choice comes to

An option, a number, and the product itself can each have `effects`, all for one of the product's base unit:

- **`prices`** are added to the product's own price, in each currency that it is sold in. An amount below zero takes some off.
- **`components`** are what it is made from. Where a quantity comes to nothing, the component is left out.
- **`operations`** add minutes to the product's operations, which are its work in order. An operation with `isOptional` is done only when a choice needs it: by adding to it, or by a component it uses.

An amount that depends on numbers is a [`Formula`](../../packages/core/src/configurator/Formula.ts): sums, products, differences, the least or greatest of several, and how many times something goes into a number. It is data, and every step is exact.

### Rules

A rule says what goes together, as data. Each has a `reason`, which is what the person choosing is told, and holds always or only `when` a condition does.

| Rule       | What it asks                                                   |
| ---------- | -------------------------------------------------------------- |
| `Requires` | One of some options of a group is chosen.                      |
| `Excludes` | None of some options of a group is chosen.                     |
| `Limits`   | A number is no less than one formula and no more than another. |

A command that leaves a product with a formula, a rule or an effect naming what it does not have is a `ValidationError`, which names every such fault.

## Choosing

`Configurator.check` answers as somebody chooses, and keeps nothing. It gives each problem with its group, its option and its reason, the options that can't be chosen now, and what each number may be. With `pricing` it gives the price as well.

`Configurator.configure` makes the choices real. Choices that may not be made are a `ValidationError`, with an issue at `choices`, the group and the option for each problem. Otherwise it gives:

- **A variant of the product**, which is quoted, ordered, stocked and made like any other. Put its id on a line. With a `skuPrefix` it has a SKU of its own.
- **A bill of materials and a routing** in effect for that variant, when it has components or operations.
- **A price**, with `pricing`: the product's own price, and a step for what each option adds.

The same choices always give the same variant, in whatever order they are made. A product has up to 1,000 variants, so offer numbers in steps that matter.

### When the product changes

`update` changes how a product is configured from now on. What was configured before keeps its variant, and:

- its price is what the changed product says, or is refused when it may no longer be made (`configurator.no-longer-offered`);
- its bill and routing stay until the same is configured again. Then their next revisions take over. One that is no longer needed is retired.

A work order that was released keeps what it was released with.

## From an order to the work

A confirmed [sales order](../sales/README.md) for a configuration can have its [work order](../manufacturing/README.md) planned by itself. `effect-biz-orm` has the subscriber that does it, [`SalesLink.makeToOrder`](../orm/configurator.md#made-to-order).

## Errors

| Code | When |
| --- | --- |
| `configurator.kit` | The product is a kit. |
| `configurator.not-manufacturable` | It has components or operations, and is not a product the business makes. |
| `configurator.work-centre` | An operation's work centre is archived, or is another company's. |
| `configurator.no-longer-offered` | A configuration has no price, as the product has changed and it may no longer be made. |

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./configurator/ConfigurableProduct` | The `ConfigurableProduct` entity: its groups, effects and operations. |
| `./configurator/Formula`, `./configurator/Rule` | How amounts are worked out, and what may be chosen together. |
| `./configurator/Choice` | What was chosen, and what `check` says of it. |
| `./configurator/Configuration` | The `Configuration` entity, and what `configure` takes and gives. |
| `./configurator/ConfigurableProducts`, `./configurator/Configurator` | The services, their actions, and the `make` and `Implementation` of a provider. |
| `./configurator/ConfigurableProductEvent`, `./configurator/ConfigurationEvent` | The domain events their commands record. |
| `./configurator/ConfiguredOrderEvent` | What is recorded while a sales order has its work orders made. |
| `./configurator/HttpApi` | The same over JSON:API. It needs `@thomasfosterau/effect-jsonapi`. |
| `./configurator/Rpc` | The same over `effect/rpc`. |
| `./configurator/ProviderInternal` | The engine, for providers. It may change in any release. |
