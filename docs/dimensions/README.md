# Dimensions

What a business tells its figures apart by, beside the account they are in: cost centres, departments, projects, or anything of its own.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect, Option } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";

export const reorganise = Effect.gen(function* () {
  const dimensions = yield* Dimensions.Dimensions;
  const values = yield* DimensionValues.DimensionValues;
  const { id: dimensionId } = yield* dimensions.create({
    code: "cost-centre",
    name: "Cost centre",
  });
  const shops = yield* values.create({ dimensionId, code: "SHOPS", name: "Shops" });
  const perth = yield* values.create({
    dimensionId,
    code: "PER",
    name: "Perth",
    parentId: shops.id,
  });
  const west = yield* values.create({ dimensionId, code: "WEST", name: "Western Australia" });

  // From July, Perth is part of the west.
  yield* values.update(perth.id, {
    validTo: Option.some(CalendarDate.CalendarDate.make("2026-06-30")),
    replacedById: Option.some(west.id),
  });
  const { items } = yield* values.find({ eq: { dimensionId } });
  return items.map(({ code }) => code);
});

console.log(Effect.isEffect(reorganise)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/dimensions.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Dimensions

A dimension has a `code`, such as `cost-centre`, that never changes. All of a tenant's companies share it. `Dimension.standard` has the ones most businesses use: create those you want, and any of your own.

- **`level`** says whether each `line` of a document has a value of its own, or every line of the `document` has the same one.
- **`validFrom` and `validTo`** are the first and last days that documents may have it. Either may be left out.

## Values

A value is one cost centre, or one project. Its `code` is unique in its dimension, whatever its case, and never changes. It may be part of another with `parentId`, and has the same dates as a dimension does.

### When the business is reorganised

What was written with a value keeps it. Nothing is rewritten.

- **To retire a value**, give it a last day with `validTo`.
- **To merge it into another**, give it a last day and `replacedById`. `DimensionValue.currentOf` says what a value is on a day, through however many changes, so a report can add old figures to new.
- **To take it off lists**, archive it. A value that another is part of, or is replaced by, can't be archived (`dimensions.value-in-use`).

## On a line

A line names its values with a [`DimensionSet`](../../packages/core/src/DimensionSet.ts): a value's id for each dimension's code. Journals carry them today, and the ledger [reports by them](../ledger/README.md). Nothing checks yet that the values a line names exist: check them before you post.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./dimensions/Dimension` | The `Dimension` entity, and the `standard` ones. |
| `./dimensions/DimensionValue` | The `DimensionValue` entity, and `currentOf`. |
| `./dimensions/Dimensions`, `./dimensions/DimensionValues` | The services, their actions, and the `make` and `Implementation` of a provider. |
| `./dimensions/DimensionEvent`, `./dimensions/DimensionValueEvent` | The domain events their commands record. |
| `./dimensions/HttpApi` | The same over JSON:API. It needs `@thomasfosterau/effect-jsonapi`. |
| `./dimensions/Rpc` | The same over `effect/rpc`. |
