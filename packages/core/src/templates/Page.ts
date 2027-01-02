/**
 * The page that the default templates share, and its parts, for templates of
 * your own.
 *
 * It is for paper of any size and for a screen, with tables that a screen
 * reader can read out. It has no script, and loads nothing but the logo.
 *
 * See {@link page} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import type * as Document from "../Document.js";
import { html, isolate } from "./Html.js";
import type * as Html from "./Html.js";

/** A label and what it is of; left out when that is `None`. */
export type Fact = readonly [label: string, value: Option.Option<string>];

const pairs = (kind: "facts" | "sums", all: ReadonlyArray<Fact>): Html.Html =>
  html`<dl class="${kind}">
    ${Array.map(all, ([label, value]) =>
      Option.map(
        value,
        (text) =>
          html`<div>
            <dt>${label}</dt>
            <dd>${isolate(text)}</dd>
          </div>`,
      ),
    )}
  </dl>`;

/** Facts side by side, such as a document's number and its day. */
export const facts = (all: ReadonlyArray<Fact>): Html.Html => pairs("facts", all);

/** What a document comes to: the last of them is the total. */
export const sums = (all: ReadonlyArray<Fact>): Html.Html => pairs("sums", all);

const registrations = (all: ReadonlyArray<Document.Registration>) =>
  Array.map(all, ({ label, value }) => html`<p>${isolate(`${label} ${value}`)}</p>`);

/** Somebody who a document names, or a place. */
export type Named = Document.Place &
  Partial<Pick<Document.Recipient, "legalName" | "registrations" | "email" | "phone">>;

/** Who a document is for, or where something goes; nothing when that is `None`. */
export const party = (label: string, named: Option.Option<Named>): Option.Option<Html.Html> =>
  Option.map(
    named,
    ({ name, addressLines, legalName = name, registrations: known = [], ...contact }) =>
      html`<section>
        <h2>${label}</h2>
        <p><strong>${isolate(name)}</strong></p>
        ${
          legalName === name ? "" : html`<p>${isolate(legalName)}</p>`
        }${Array.map(addressLines, (line) => html`<p>${isolate(line)}</p>`)}${registrations(known)}${Option.map(
          contact.email ?? Option.none(),
          (email) => html`<p>${isolate(email)}</p>`,
        )}${Option.map(contact.phone ?? Option.none(), (phone) => html`<p>${isolate(phone)}</p>`)}
      </section>`,
  );

/** A column of a table of `Row`s. */
export interface Column<Row> {
  /** What is at its head. */
  readonly label: string;
  /** What a row has in it. */
  readonly cell: (row: Row) => Html.Content;
  /** What it holds: text unless given. The `name` column says what each row is of. */
  readonly kind?: "amount" | "name";
}

/** A column that is there only when one of the rows has something in it. */
export const columnIfAny = <Row, A>(
  rows: ReadonlyArray<Row>,
  label: string,
  value: (row: Row) => Option.Option<A>,
  write: (value: A) => Html.Piece,
  kind?: Column<Row>["kind"],
): ReadonlyArray<Column<Row>> =>
  Array.some(rows, (row) => Option.isSome(value(row)))
    ? [
        {
          label,
          cell: (row) => Option.map(value(row), write),
          ...(kind !== undefined && { kind }),
        },
      ]
    : [];

const classOf = ({ kind }: Pick<Column<never>, "kind">) => (kind === "amount" ? "amount" : "text");

/** A table, whose caption is for those who cannot see it. */
export const table = <Row>(
  caption: string,
  columns: ReadonlyArray<Column<Row>>,
  rows: ReadonlyArray<Row>,
): Html.Html =>
  html`<table>
    <caption>
      ${caption}
    </caption>
    <thead>
      <tr>
        ${Array.map(
          columns,
          (column) => html`<th scope="col" class="${classOf(column)}">${column.label}</th>`,
        )}
      </tr>
    </thead>
    <tbody>
      ${Array.map(
        rows,
        (row) =>
          html`<tr>
            ${Array.map(columns, (column) =>
              column.kind === "name"
                ? html`<th scope="row" class="text">${isolate(column.cell(row))}</th>`
                : html`<td class="${classOf(column)}">${isolate(column.cell(row))}</td>`,
            )}
          </tr>`,
      )}
    </tbody>
  </table>`;

/** Something smaller beneath what a row is of, such as a remark. */
export const beneath = (content: Html.Content): Html.Html =>
  html`<small>${isolate(content)}</small>`;

/** A remark under its label; nothing when that is `None`. */
export const remark = (label: string, text: Option.Option<string>): Option.Option<Html.Html> =>
  Option.map(
    text,
    (words) =>
      html`<section class="remark">
        <h2>${label}</h2>
        <p>${isolate(words)}</p>
      </section>`,
  );

/** The scripts that are written from right to left. */
const rightToLeft = ["Adlm", "Arab", "Aran", "Hebr", "Nkoo", "Rohg", "Syrc", "Thaa"];

const directionOf = (locale: string) =>
  Array.contains(rightToLeft, new Intl.Locale(locale).maximize().script ?? "") ? "rtl" : "ltr";

/** A name, a hex code or a function of numbers: nothing that could end the declaration it is in. */
const isColour = (colour: string) =>
  /^(#[\da-f]{3,8}|[a-z]+|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\([\d\s.,%/a-z+-]*\))$/iu.test(
    colour,
  );

const isPicture = (url: string) => /^(https:\/\/|data:image\/)/iu.test(url);

/** What a page's own style sheet says. It is never given any text. */
const style = html`<style>
  :root {
    color-scheme: light;
  }
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0 auto;
    max-width: 52rem;
    padding: 2rem;
    color: #1a1a1a;
    background: #fff;
    font:
      0.875rem/1.45 system-ui,
      "Helvetica Neue",
      Arial,
      sans-serif;
    overflow-wrap: anywhere;
  }
  p,
  dl,
  dd,
  h1,
  h2 {
    margin: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem 2rem;
    padding-bottom: 1rem;
    border-bottom: 3px solid var(--brand);
  }
  header .issuer {
    text-align: end;
  }
  .logo {
    display: block;
    max-width: 14rem;
    max-height: 4.5rem;
    margin-bottom: 0.75rem;
    margin-inline-start: auto;
  }
  h1 {
    font-size: 1.75rem;
    line-height: 1.2;
  }
  h2 {
    font-size: 0.75rem;
    font-weight: 600;
    color: #555;
  }
  .notice {
    display: inline-block;
    margin-top: 0.5rem;
    padding: 0.125rem 0.625rem;
    border: 2px solid #a30000;
    color: #a30000;
    font-weight: 700;
  }
  .parties {
    display: flex;
    flex-wrap: wrap;
    gap: 1.5rem 3rem;
    margin-top: 1.5rem;
  }
  .parties section {
    flex: 1 1 14rem;
  }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 2.5rem;
    margin-top: 1.5rem;
  }
  .facts dt {
    font-size: 0.75rem;
    font-weight: 600;
    color: #555;
  }
  table {
    width: 100%;
    margin-top: 1.5rem;
    border-collapse: collapse;
  }
  caption {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  th,
  td {
    padding: 0.5rem 0.75rem 0.5rem 0;
    text-align: start;
    vertical-align: top;
    font-weight: 400;
    border-bottom: 1px solid #ccc;
  }
  thead th {
    font-size: 0.75rem;
    font-weight: 600;
    color: #555;
    vertical-align: bottom;
    border-bottom: 1px solid #1a1a1a;
  }
  .text {
    min-width: 5rem;
  }
  th[scope="row"] {
    min-width: 10rem;
  }
  main > small {
    margin-top: 0.5rem;
  }
  .amount {
    text-align: end;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  th:last-child,
  td:last-child {
    padding-inline-end: 0;
  }
  small {
    display: block;
    font-size: 0.8125rem;
    color: #555;
  }
  .sums {
    width: fit-content;
    min-width: 16rem;
    margin: 1rem 0 0;
    margin-inline-start: auto;
    font-variant-numeric: tabular-nums;
  }
  .sums div {
    display: flex;
    justify-content: space-between;
    gap: 2rem;
    padding: 0.25rem 0;
  }
  .sums div:last-child {
    margin-top: 0.25rem;
    padding-top: 0.5rem;
    border-top: 2px solid #1a1a1a;
    font-size: 1.125rem;
    font-weight: 700;
  }
  .remark {
    margin-top: 1.5rem;
  }
  .remark p,
  footer {
    white-space: pre-line;
  }
  footer {
    margin-top: 2rem;
    padding-top: 0.75rem;
    border-top: 1px solid #ccc;
  }
  @page {
    margin: 15mm;
  }
  @media print {
    body {
      max-width: none;
      padding: 0;
      font-size: 9.5pt;
      print-color-adjust: exact;
    }
    table ~ table {
      break-inside: avoid;
    }
    thead {
      display: table-header-group;
    }
    tr,
    .sums,
    .remark,
    .parties section,
    footer {
      break-inside: avoid;
    }
  }
</style>`;

/** The content security policy of a page: no script, and nothing from elsewhere but pictures. */
const policy = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'";

/**
 * A whole page: who the document is from, its title, number and notice, what
 * it is given, and the company's footer.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
 * import * as Page from "@thomasfosterau/effect-biz/templates/Page";
 * import * as Template from "@thomasfosterau/effect-biz/templates/Template";
 *
 * // An invoice that says only who it is for and what they owe.
 * const brief = Template.make(InvoiceDocument.InvoiceDocument, (document) => {
 *   const { labels, recipient, totals, dueOn } = document;
 *   return Page.page(document, [
 *     Page.party(labels.customer, recipient),
 *     Page.sums([[`${labels.total}, ${labels.dueOn} ${dueOn.text}`, Option.some(totals.total.text)]]),
 *   ]);
 * });
 *
 * console.log(brief.type); // "invoice"
 * ```
 */
export const page = (
  {
    locale,
    title,
    number,
    notice,
    issuer,
  }: Pick<Document.Head<string, never>, "locale" | "title" | "number" | "notice" | "issuer">,
  content: Html.Content,
): Html.Html => {
  const colour = Option.getOrElse(Option.filter(issuer.colour, isColour), () => "#1a1a1a");
  const contacts = Array.getSomes([issuer.phone, issuer.email, issuer.website]);
  return html`<!doctype html>
    <html lang="${locale}" dir="${directionOf(locale)}">
      <head>
        <meta charset="utf-8" />
        <meta http-equiv="Content-Security-Policy" content="${policy}" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title}${Option.map(number, (each) => ` ${each}`)}</title>
        ${style}
      </head>
      <body style="--brand: ${colour}">
        <header>
          <div>
            <h1>${title}</h1>
            ${Option.map(number, (each) => html`<p>${isolate(each)}</p>`)}${Option.map(
              notice,
              (each) => html`<p class="notice">${each}</p>`,
            )}
          </div>
          <div class="issuer">
            ${Option.map(
              Option.filter(issuer.logo, isPicture),
              (url) => html`<img class="logo" src="${url}" alt="" />`,
            )}
            <p><strong>${isolate(issuer.name)}</strong></p>
            ${
              issuer.legalName === issuer.name ? "" : html`<p>${isolate(issuer.legalName)}</p>`
            }${registrations(issuer.registrations)}${Array.map(
              issuer.addressLines,
              (line) => html`<p>${isolate(line)}</p>`,
            )}${Array.map(contacts, (each) => html`<p>${isolate(each)}</p>`)}
          </div>
        </header>
        <main>${content}</main>
        ${Option.map(issuer.footer, (text) => html`<footer>${isolate(text)}</footer>`)}
      </body>
    </html> `;
};
