# `@thomasfosterau/effect-biz/templates`

The default HTML templates of printed documents, and what hosts make their own from. Guide: [`docs/templates/`](../../../../docs/templates/).

## Boundary

Plain functions from a document's data to HTML, the service that chooses one, and the one that keeps the file on what was printed. No entity, no state and no dependency: a PDF is made behind `PdfRenderer`. Not a domain module, so `scripts/new-module.ts` did not make it.

Imports core's foundation, and of a domain module only its `…Document` files. No module imports it.

## Invariants

- **Every text goes through `html`**, which escapes it. Nothing is put in a `style` or a `script`, and there is no script. A logo is only an `https:` or `data:image/` URL, and a colour only what `isColour` accepts.
- **A template looks nothing up and writes no value itself**: the texts and labels are the document's. A word that is missing is a label to add to the document, never English in a template.
- **The brand's colour is never that of text**, as nothing checks its contrast.
- **A document of a new type gets a default template** in `DefaultTemplates.all`, with a snapshot in `tests/templates/`.
- **A file is made before the transaction** that keeps it, and `Rendered` is recorded in that transaction. The event names nobody.

## Terms

- **Template** — a function from one type of document to a page.
- **Host's template** — one that takes the place of a default for every company. **Company's template** — one that takes the place of both for one company.
