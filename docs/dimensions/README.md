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

A line names its values with a [`DimensionSet`](../../packages/core/src/DimensionSet.ts): a value's id for each dimension's code. Documents, stock moves and journals carry them, and the ledger [reports by them](../ledger/README.md). The ledger doesn't check them. The modules' own documents are [settled as they are committed to](#in-the-modules-documents); work out those of anything else that you post with `LineDimensions`.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import * as LineDimensions from "@thomasfosterau/effect-biz/dimensions/LineDimensions";
import * as Resolution from "@thomasfosterau/effect-biz/dimensions/Resolution";

const order = NumberSequence.DocumentType.make("sales.order");

export const sellDesk = Effect.fnUntraced(function* (perth: DimensionSet.ValueId) {
  const settings = yield* DimensionSettings.DimensionSettings;
  const defaults = yield* DimensionDefaults.DimensionDefaults;
  const lineDimensions = yield* LineDimensions.LineDimensions;
  const desk = { entityKind: "Product", entityId: "desk" };

  // Every line of an order needs a cost centre, and the desk's is Perth.
  yield* settings.configure({ required: [{ dimension: "cost-centre", documentTypes: [order] }] });
  yield* defaults.set({ ...desk, dimensions: { "cost-centre": perth } });

  const resolution = yield* lineDimensions.resolve({
    documentType: order,
    on: CalendarDate.CalendarDate.make("2026-07-01"),
    lines: [{ id: "1", sources: { product: [desk] } }],
  });
  // `explanations` says that Perth is the product's default.
  return yield* Effect.fromResult(Resolution.accept(resolution));
});

console.log(Effect.isEffect(sellDesk)); // true
```

### Where a value comes from

For each dimension, a line gets the first of these that there is:

1. What the line says.
2. What the document says for all of its lines.
3. The default of a record that the line or its document is about, in the company's `precedence`: by default its product, then its party, employee and warehouse. Of several records of one kind, such as a variant and its product, the first comes first.
4. The company's own default.

A dimension of the whole document (`level: "document"`) takes only what the document says, or what every line that has one agrees on, and the defaults of the document's own records and of the company.

A default that has been replaced by the document's day gives what took its place. One that is of no use that day is passed over for the next. Both are in the line's `explanations`. What the line or its document says is never changed.

### What is refused

`resolve` refuses nothing, so that a draft can show its `problems`. `Resolution.accept` refuses the first of them, as a `BusinessRuleViolation`:

| Code | The line |
| --- | --- |
| `dimensions.unknown-dimension` | Names a dimension that the tenant does not have, or that is not in use that day. |
| `dimensions.same-for-document` | Has another value than the rest of the document for a dimension that is the whole document's. |
| `dimensions.value-not-usable` | Names a value that is not for that day, is archived, or is of another dimension. |
| `dimensions.required` | Has no value for a dimension that its type of document needs. |
| `dimensions.combination` | Has a value that needs another beside it, and doesn't have that one. |
| `dimensions.too-many` | Comes to more dimensions than a line may have, which is 20. |

Settings and defaults are each company's own. A combination says that a line with any of some values (`when`) needs one of some others (`needs`), and a value counts as every value that it is part of.

### In the modules' documents

A document settles the dimensions of its lines as it is committed to. Each line then keeps what the company's rules give it, and the document is refused if anything is wrong.

| Document                | `documentType`           | When                        | On which day  |
| ----------------------- | ------------------------ | --------------------------- | ------------- |
| Quotation               | `sales.quotation`        | It is sent.                 | Today         |
| Sales order             | `sales.order`            | It is confirmed or amended. | Today         |
| Requisition             | `purchasing.requisition` | It is submitted.            | Today         |
| Purchase order          | `purchasing.order`       | It is submitted or amended. | The order's   |
| Supplier bill or credit | `bills.bill`             | It is submitted.            | The bill's    |
| Invoice                 | `invoicing.invoice`      | It is issued.               | The invoice's |

- **Provide `DocumentLink.layer`** of [`effect-biz-orm`](../orm/dimensions.md#settling-documents) for that, or fill the port `DocumentDimensions` yourself. Without either, lines keep what they say and nothing is checked.
- **A draft stays as it was written.** Show what it would get with `LineDimensions.resolve`.
- **An amendment** settles the lines that it adds, and those whose dimensions it changes. The rest stay as they are, even if a value of theirs has ended since.
- **A credit note** has the dimensions of the invoice that it credits, and is not checked.
- **An invoice for an order** is checked like any other. If a value has ended since the order, change the draft's line before you issue it.
- **Defaults go by** the line's `Variant` and `Product`, the customer or supplier (`Party`), the sales representative or whoever a requisition is for (a `Party` too, as the `employee`), and the `Warehouse` that the document names. A bill's line has no `Product`: it takes its dimensions from the order that it is for.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./dimensions/Dimension` | The `Dimension` entity, and the `standard` ones. |
| `./dimensions/DimensionValue` | The `DimensionValue` entity, and `currentOf`. |
| `./dimensions/Dimensions`, `./dimensions/DimensionValues` | The services, their actions, and the `make` and `Implementation` of a provider. |
| `./dimensions/DimensionSettings`, `./dimensions/Settings` | What a company asks: precedence, its own defaults, what is required, and combinations. |
| `./dimensions/DimensionDefaults`, `./dimensions/Defaults` | What a product, party, employee or warehouse gives a company's lines. |
| `./dimensions/LineDimensions` | The service that works out the dimensions of a document's lines. Its `layer` needs the four above. |
| `./dimensions/Resolution` | What it asks and answers, and the pure rules: `resolve` and `accept`. |
| `./dimensions/DimensionEvent`, `./dimensions/DimensionValueEvent`, `./dimensions/SettingsEvent`, `./dimensions/DefaultsEvent` | The domain events their commands record. |
| `./dimensions/HttpApi` | The same over JSON:API. It needs `@thomasfosterau/effect-jsonapi`. |
| `./dimensions/Rpc` | The same over `effect/rpc`. |
