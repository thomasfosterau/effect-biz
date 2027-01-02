# Printed documents

`./Document` is the data of a printed document, such as a [purchase order](../purchasing/orders.md#printing), a [packing slip](../inventory/shipments.md#packing-slips), a [quotation](../sales/quotations.md#printing) or an [invoice](../invoicing/README.md#printing). It has everything a template lays out, so that the template looks nothing up. [`./templates`](../templates/README.md) lays it out as HTML, or give it to templates of your own.

## What a document has

| Field | What it is |
| --- | --- |
| `type` | Its kind, such as `"purchase-order"`, which a template is chosen by. |
| `companyId` | The company it is from, whose templates it is laid out with. |
| `source` | The entity it prints, and its version. |
| `locale`, `title`, `number` | The language it is in, what it is called and its number, if it has one yet. |
| `notice` | What a reader must see first, such as that it is a draft. |
| `issuer`, `recipient` | Who it is from and for: names, registrations, printed addresses and contacts. |
| `labels` | What its parts are called, in its language. |

Each document adds its own. An amount, a day, a quantity or a percentage is `{ value, text }`: the exact value, and how the locale writes it. Writing never rounds, so a price of a tenth of a cent keeps its digits.

Its `schema` encodes it as JSON. Keep that JSON to print the same document again: an order may change, and so may the company's name and brand.

## Your brand

A company's record has its names and registrations. What else its documents say, `Document.Branding` answers:

```ts
import { Effect, Layer, Option } from "effect";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Document from "@thomasfosterau/effect-biz/Document";

export const layerBranding = Layer.succeed(Document.Branding, {
  // By the company's id, where you have several.
  brandOf: () =>
    Effect.succeed({
      address: new Address.Address({
        lines: ["1 Example St"],
        locality: Option.some("Sydney"),
        subdivision: Option.some("NSW"),
        postcode: Option.some("2000"),
        country: Country.CountryCode.make("AU"),
      }),
      email: "accounts@example.com",
      logo: "https://example.com/logo.svg",
      footer: "Pay to BSB 000-000, account 12345678",
    }),
});

console.log(Layer.isLayer(layerBranding)); // true
```

`Document.layerUnbranded` adds nothing.

## Labels

Labels are in English. A [locale package](localisation.md#writing-a-locale-package) translates them, or renames them where a country has its own word:

```ts
import { Option } from "effect";
import * as Document from "@thomasfosterau/effect-biz/Document";

const { labelOf } = Document.makeLabels([
  { locale: "fr", labels: { total: "Total", "purchase-order.total": "Total hors taxe" } },
]);

// Of one type of document before all of them, and "fr" where there is no "fr-CA".
console.log(labelOf({ locale: "fr-CA", type: "purchase-order", key: "total" })); // Some("Total hors taxe")
console.log(Option.isNone(labelOf({ locale: "de", type: "purchase-order", key: "total" }))); // true
```

In a `Localisation.Locale` they are its `documentLabels`. An identifier's scheme is called by what follows its last dot (`AU.ABN` is "ABN") unless there is a label for it: `identifier.AU.ABN`.

## Adding one to a module

Declare it with `Document.define`, whose example is a whole document. Fill it with a function from the entity and a `Document.Writer`, and read the entity through its own service, which authorises the caller: `Document.writer` does not. `./purchasing/PurchaseOrderDocument` is the example to follow. Then give it a default template in `packages/core/src/templates/DefaultTemplates.ts`.
