/**
 * A template: a plain function from the data of a printed document to the
 * HTML of a page.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Document from "../Document.js";
import type * as Html from "./Html.js";

/** What every printed document has that a template is chosen by. */
export type AnyDocument = Pick<Document.Head<string, never>, "type" | "companyId">;

/** A template of one type of document. */
export interface Template {
  /** The type of document that it lays out. */
  readonly type: string;
  /** The document's page; `None` for a document that is not of this type. */
  readonly render: (document: AnyDocument) => Option.Option<Html.Html>;
}

/**
 * A template of a document, such as `PurchaseOrderDocument`.
 *
 * @example
 * ```ts
 * import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
 * import { html } from "@thomasfosterau/effect-biz/templates/Html";
 * import * as Template from "@thomasfosterau/effect-biz/templates/Template";
 *
 * const invoice = Template.make(
 *   InvoiceDocument.InvoiceDocument,
 *   ({ title, totals }) => html`<h1>${title}</h1><p>${totals.total.text}</p>`,
 * );
 * console.log(invoice.type); // "invoice"
 * ```
 */
export const make = <
  Type extends string,
  Label extends string,
  Fields extends Schema.Struct.Fields,
>(
  { type, schema }: Document.Definition<Type, Label, Fields>,
  render: (document: Document.Definition<Type, Label, Fields>["schema"]["Type"]) => Html.Html,
): Template => {
  const isDocument = Schema.is(schema);
  return {
    type,
    render: (document) => (isDocument(document) ? Option.some(render(document)) : Option.none()),
  };
};
