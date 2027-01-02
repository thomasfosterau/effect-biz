# Manufacturing

Manufacturing: bills of materials, which say what a product is made from, in revisions.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";

const each = Quantity.UnitCode.make("EA");
const metres = Quantity.UnitCode.make("MTR");

// Ten tables take 40 legs, and 28 m of edging with 5% more for what is cut off.
export const describeTable = Effect.fnUntraced(function* (
  table: Product.VariantId,
  leg: Product.VariantId,
  edging: Product.VariantId,
) {
  const bills = yield* BillsOfMaterials.BillsOfMaterials;
  const draft = yield* bills.create({
    variantId: table,
    quantity: new Quantity.Quantity({ amount: Decimal.make("10"), unit: each }),
    components: [
      {
        variantId: leg,
        quantity: new Quantity.Quantity({ amount: Decimal.make("40"), unit: each }),
      },
      {
        variantId: edging,
        quantity: new Quantity.Quantity({ amount: Decimal.make("28"), unit: metres }),
        scrap: new Percentage.Percentage({ value: Decimal.make("5") }),
      },
    ],
  });
  const { revision, status } = yield* bills.activate(draft.id);

  return `Revision ${revision} is ${status}`;
});

console.log(BillsOfMaterials.actions.action("activate")); // "bill-of-materials:activate"
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/manufacturing.md) runs this same program.
- **Somewhere else.** `BillsOfMaterials.make` takes what a provider does ([Providers](../core/providers.md)).

## A bill's life

A bill is one company's, and for one variant of a [product](../catalogue/README.md) that `isManufacturable`. Each is a revision: a variant's first bill is revision 1, and the next that is drafted is 2.

| Status     | What may be done                                                                  |
| ---------- | --------------------------------------------------------------------------------- |
| `draft`    | `update`, `activate`, `archive`.                                                  |
| `active`   | `activate` again, to change its days; `retire`. What it is made of never changes. |
| `obsolete` | `archive`. It is in effect on no day.                                             |

To change a recipe, `revise` the bill: that drafts the next revision with all that is on it, whatever its status. A component keeps its id from one revision to the next, so that you can tell what changed.

## Which one is in effect

`activate` puts a bill into effect from a day (`from`: today in the company's time zone unless you give one), for good or until its last day (`until`).

`BillOfMaterials.inEffect` says which of a variant's bills is in effect on a day: of the active ones, the one that started last. So a new revision takes over on its first day, and nothing has to be done to the one before. When the new one has a last day, the one before is in effect again after it.

`retire` takes a bill out of effect for every day, also those gone by. To stop using one after a day, `activate` it `until` then.

## Components

A component's `quantity` is how much of it ends up in the whole `quantity` of the bill, in any unit its product converts.

- **`scrap`** is what is used up on top of that: 5% of 100 m takes 105 m.
- **`isOptional`** components are used only when somebody asks for them.
- **`alternates`** may be used in its place, the first to turn to first. Each says how much of it does what the component does.
- **`operation`** is the code of the step of the work that uses it.

`isPhantom` is for a variant that is only ever made on the way to something else, and never put into stock.

`byProducts` are what else comes of the work. Each says its `costShare`: nothing for what is only left over, and more for a co-product that bears part of the cost.

`update` replaces all of the components, or all of the by-products, when it is given any. Give a component its `id` to keep it.

## What is refused

| Code | Why |
| --- | --- |
| `manufacturing.not-manufacturable` | The product is not one the business makes, or is a kit or a service. |
| `manufacturing.kit` | A component, an alternate or a by-product is a kit. Name what is in it. |
| `manufacturing.cycle` | The variant would be part of itself, by way of bills that are in effect on the bill's first day or later. A draft has no days, so only bills with no last day count. |
| `manufacturing.cost-shares` | The by-products bear more than all of the cost. |
| `manufacturing.no-components` | It is activated with nothing to make it from. |
| `manufacturing.days` | Its last day is before its first. |
| `catalogue.undefined-conversion`, `catalogue.unknown-unit` | A quantity is in a unit that its product doesn't convert, or that nobody has. |

Two people who each activate one half of a cycle at the same moment are not stopped.

## Finding them

`find` takes a variant, a product, a company, a status or a revision, and `componentVariantIds`: the bills that use one of these variants, as a component or as an alternate.

## What it does not do yet

It has no work centres, routings or production orders. Nothing works out what a bill comes to for a quantity, down through the bills of its components, or what it costs.

## Events

`manufacturing.bill-of-materials.created`, `.updated`, `.activated`, `.retired`, `.archived` and `.restored`. They carry ids, the revision and its days. `BillOfMaterialsEvent.auditTrail` is their list for `AuditTrail.subscriber`.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./manufacturing/BillsOfMaterials` | The service, its `actions`, and the `make` and `Implementation` of a provider. |
| `./manufacturing/BillOfMaterials` | The `BillOfMaterials` entity, which one is in effect, and the commands' inputs. |
| `./manufacturing/BillOfMaterialsEvent` | The domain events its commands record. |
| `./manufacturing/HttpApi`, `./manufacturing/Rpc` | The service over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
