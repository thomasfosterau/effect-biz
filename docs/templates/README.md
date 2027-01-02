# Templates

`@thomasfosterau/effect-biz/templates` lays out a [printed document](../core/documents.md) as an HTML page: quotations, order confirmations, purchase orders, packing slips, invoices and credit notes. A browser prints the page or saves it as a PDF, on any size of paper.

## Rendering

Read the document from its own service, which authorises the caller, and give it to `DocumentTemplates.render`:

```ts
import { Effect, Layer } from "effect";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";

export const pageOf = Effect.fnUntraced(function* (id: Invoice.InvoiceId) {
  const documents = yield* InvoiceDocuments.InvoiceDocuments;
  const templates = yield* DocumentTemplates.DocumentTemplates;
  return yield* templates.render(yield* documents.invoice(id));
});

export const layerTemplates = DocumentTemplates.layer().pipe(
  Layer.provide(DocumentTemplates.layerNoCompanyTemplates),
);

console.log(Layer.isLayer(layerTemplates)); // true
```

The template looks nothing up, so a document that you kept as JSON renders again as it was. The logo, colour and footer are the company's [brand](../core/documents.md#your-brand), and the words are its [labels](../core/documents.md#labels). `render` authorises nothing. A document with no template is a `BusinessRuleViolation`, `templates.no-template`.

Serve the page as `text/html; charset=utf-8`. The [example host](../../examples/host/src/Pages.ts) does.

## Files

`DocumentFiles` makes a file of a document, as `"pdf"` or as `"html"`:

- **`make`** gives its name, media type and bytes, for a download or an email.
- **`keep`** also [attaches](../core/records.md) it to the record that was printed, and records `documents.document.rendered`. The event names the file, and the record and its version. Keep a file when you send it: printing again prints the record as it is now, with the brand and templates of now.

```ts
import { Effect, Layer } from "effect";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as DocumentEvent from "@thomasfosterau/effect-biz/templates/DocumentEvent";
import * as DocumentFiles from "@thomasfosterau/effect-biz/templates/DocumentFiles";
import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";

export const keepInvoice = Effect.fnUntraced(function* (id: Invoice.InvoiceId) {
  const documents = yield* InvoiceDocuments.InvoiceDocuments;
  const files = yield* DocumentFiles.DocumentFiles;
  return yield* files.keep(yield* documents.invoice(id), "pdf");
});

// Refuses every PDF, as `templates.no-pdf`: give it a renderer of yours instead.
export const layerFiles = DocumentFiles.layer.pipe(Layer.provide(PdfRenderer.layerNone));

console.log(DocumentEvent.Rendered.type); // "documents.document.rendered"
```

effect-biz sends no email: subscribe to the event, read the file with `Attachments.content` and send it yourself. `DocumentFiles` authorises nothing, so ask whether the caller may keep a file on the record before you call `keep`.

`PdfRenderer` is the port that makes a PDF of a page. [`@thomasfosterau/effect-biz-cloudflare`](../cloudflare/README.md) fills it with Cloudflare's browser service, and any browser of yours that prints will do.

## Your own templates

A template is a function from the document's data to HTML. `html` escapes any text it is given, and `Page` has the parts that the defaults are made of:

```ts
import { Option } from "effect";
import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import { html } from "@thomasfosterau/effect-biz/templates/Html";
import * as Page from "@thomasfosterau/effect-biz/templates/Page";
import * as Template from "@thomasfosterau/effect-biz/templates/Template";

export const receipt = Template.make(InvoiceDocument.InvoiceDocument, (document) => {
  const { labels, lines, recipient, totals } = document;
  return Page.page(document, [
    Page.party(labels.customer, recipient),
    Page.table(
      labels.title,
      [
        { label: labels.description, kind: "name", cell: ({ description }) => description },
        { label: labels.lineAmount, kind: "amount", cell: ({ amount }) => amount.text },
      ],
      lines,
    ),
    Page.sums([[labels.total, Option.some(totals.total.text)]]),
    html`<p>Keep this for your records.</p>`,
  ]);
});

// For every company, in place of the default.
export const layer = DocumentTemplates.layer([receipt]);

console.log(receipt.type); // "invoice"
```

`Page.page` is optional: a template may write a whole page of its own. If it does, escape is all that `html` does for you. Put an attribute's value in quotes, check any URL, and put no text in a `script` or a `style`.

## A company's own

`CompanyTemplates` knows the templates that one company has of its own, which come before the host's. `companyId` is the company that the document is from:

```ts
import { Effect, Layer, Option } from "effect";
import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import { html } from "@thomasfosterau/effect-biz/templates/Html";
import * as Template from "@thomasfosterau/effect-biz/templates/Template";

const plain = Template.make(
  InvoiceDocument.InvoiceDocument,
  ({ number, totals }) =>
    html`<!doctype html><title>${number}</title>
      <p>${totals.total.text}</p>`,
);

const clay = "0190a6e4-1c2d-7abc-8def-0000000000c1";

export const layerCompanyTemplates = Layer.succeed(DocumentTemplates.CompanyTemplates, {
  find: (companyId, type) =>
    Effect.succeed(Option.liftPredicate(plain, () => companyId === clay && type === plain.type)),
});

console.log(Layer.isLayer(layerCompanyTemplates)); // true
```

## What is safe in a default page

Text from your records is always escaped. A page has no script, and its content security policy allows none. It loads only its logo, from an `https:` URL or a `data:image/` one; any other URL is left out. A colour that is not a plain CSS colour is ignored.
