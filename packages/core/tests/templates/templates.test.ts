/** Unit: what the templates write, what they keep out, and which of them is used. */
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { describe, expect } from "vite-plus/test";
import * as InvoiceDocument from "@thomasfosterau/effect-biz/invoicing/InvoiceDocument";
import * as PurchaseOrderDocument from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocument";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import { html } from "@thomasfosterau/effect-biz/templates/Html";
import * as Template from "@thomasfosterau/effect-biz/templates/Template";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { as } from "../catalogue/fixtures.ts";
import {
  companyId,
  creditNote,
  invoice,
  packingSlip,
  purchaseOrder,
  quotation,
  salesOrder,
} from "./fixtures.ts";

const render = (document: Template.AnyDocument) =>
  DocumentTemplates.DocumentTemplates.use((templates) => templates.render(document)).pipe(
    as("ana"),
  );

/** A page without its style sheet, a line for each element. */
const outline = (page: string) =>
  page.replace(/<style>.*<\/style>/su, "").replaceAll(/></gu, ">\n<");

const issuerWith = Effect.fnUntraced(function* (changes: {
  readonly logo?: string;
  readonly colour?: string;
}) {
  const { issuer } = yield* invoice();

  return {
    name: issuer.name,
    legalName: issuer.name,
    registrations: [],
    addressLines: [],
    email: null,
    phone: null,
    website: null,
    logo: null,
    colour: null,
    footer: null,
    ...changes,
  };
});

const defaults = DocumentTemplates.layer().pipe(
  Layer.provide(DocumentTemplates.layerNoCompanyTemplates),
);

layer(defaults)("the default templates", (it) => {
  it.effect("lay out everything that a document has", () =>
    Effect.gen(function* () {
      const documents = [
        yield* purchaseOrder(),
        yield* packingSlip(),
        yield* invoice(),
        yield* creditNote(),
        yield* quotation(),
        yield* salesOrder(),
      ];
      const pages = yield* Effect.forEach(documents, render, { concurrency: 1 });
      expect(Array.map(pages, outline)).toMatchSnapshot();
    }),
  );

  it.effect("leave out what a document does not have", () =>
    Effect.gen(function* () {
      const document = yield* invoice({
        number: null,
        notice: "Draft",
        recipient: null,
        note: null,
        paymentTerms: null,
        customerReference: null,
        earlyPayment: null,
        instalments: [],
        base: null,
        taxes: [],
      });
      const page = yield* render(document);
      const { labels } = InvoiceDocument.InvoiceDocument;
      const shown = Array.filter(
        [
          labels.customer,
          labels.note,
          labels.paymentTerms,
          labels.customerReference,
          labels.earlyPayment,
          labels.instalments,
          labels.rate,
          labels.taxCode,
        ],
        (label) => String.includes(label)(page),
      );
      expect(shown).toEqual([]);
      expect(page).toContain('<p class="notice">Draft</p>');
      expect(page).toContain("<title>Invoice</title>");
    }),
  );

  it.effect("write text as text, wherever it came from", () =>
    Effect.gen(function* () {
      const attack = `"><script>alert('x')</script>`;
      const order = yield* purchaseOrder({
        title: attack,
        number: attack,
        notice: attack,
        note: attack,
        supplierReference: attack,
        deliverTo: { name: attack, addressLines: [attack] },
        issuer: yield* issuerWith({ logo: `https://example.com/${attack}` }),
      });
      const page = yield* render(order);
      expect(page).not.toContain("<script");
      expect(page).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
      expect(page).toContain('src="https://example.com/&quot;&gt;');
    }),
  );

  it.effect("use a colour or a logo only when it can do nothing else", () =>
    Effect.gen(function* () {
      const pageWith = (changes: { readonly logo?: string; readonly colour?: string }) =>
        issuerWith(changes).pipe(
          Effect.flatMap((issuer) => invoice({ issuer })),
          Effect.flatMap(render),
        );
      const colours = [
        "#0A5C4A",
        "teal",
        "oklch(50% 0.1 160 / 0.9)",
        "red;position:fixed",
        "url(//x)",
      ];
      const used = yield* Effect.forEach(
        colours,
        (colour) =>
          Effect.map(pageWith({ colour }), (page) =>
            Option.flatMap(String.match(/--brand: ([^"]*)"/u)(page), Array.get(1)),
          ),
        { concurrency: 1 },
      );
      expect(Array.getSomes(used)).toEqual([...Array.take(colours, 3), "#1a1a1a", "#1a1a1a"]);

      const logos = [
        "https://a/b.svg",
        "data:image/png;base64,AA",
        "javascript:alert(1)",
        "http://a/b",
      ];
      const pictures = yield* Effect.forEach(
        logos,
        (logo) => Effect.map(pageWith({ logo }), String.includes("<img")),
        { concurrency: 1 },
      );
      expect(pictures).toEqual([true, true, false, false]);
    }),
  );

  it.effect("read from right to left where the language does", () =>
    Effect.gen(function* () {
      const locales = ["ar", "he-IL", "ur", "az-Arab", "az", "ja"];
      const pages = yield* Effect.forEach(
        locales,
        (locale) => Effect.flatMap(invoice({ locale }), render),
        { concurrency: 1 },
      );
      expect(Array.map(pages, String.includes('dir="rtl"'))).toEqual([
        true,
        true,
        true,
        true,
        false,
        false,
      ]);
    }),
  );

  it.effect("say so when there is none for a document", () =>
    Effect.gen(function* () {
      const { companyId: from } = yield* invoice();
      const unknown = yield* Effect.flip(render({ type: "payslip", companyId: from }));
      // It says that it is an invoice, and is not one.
      const broken = yield* Effect.flip(render({ type: "invoice", companyId: from }));
      expect([unknown, broken]).toMatchObject([
        { _tag: "BusinessRuleViolation", code: "templates.no-template" },
        { _tag: "BusinessRuleViolation", code: "templates.no-template" },
      ]);
    }),
  );
});

describe("templates of your own", () => {
  const hosts = Template.make(InvoiceDocument.InvoiceDocument, () => html`the host's`);
  const companys = Template.make(InvoiceDocument.InvoiceDocument, () => html`the company's`);
  const order = Template.make(PurchaseOrderDocument.PurchaseOrderDocument, () => html`an order`);

  it.effect("are the company's before the host's, and the host's before the default", () =>
    Effect.gen(function* () {
      const other = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");
      const services = yield* Layer.build(
        DocumentTemplates.layer([hosts]).pipe(
          Layer.provide(
            Layer.succeed(DocumentTemplates.CompanyTemplates, {
              find: (id, type) =>
                Effect.succeed(
                  Option.liftPredicate(companys, () => id === companyId && type === "invoice"),
                ),
            }),
          ),
        ),
      );
      const pages = yield* Effect.forEach(
        [yield* invoice(), yield* invoice({ companyId: other }), yield* creditNote()],
        render,
        { concurrency: 1 },
      ).pipe(Effect.provideContext(services));

      expect(Array.take(pages, 2)).toEqual(["the company's", "the host's"]);
      expect(pages[2]).toContain("<!doctype html>");
    }),
  );

  it.effect("are refused when they are for another type of document", () =>
    Effect.gen(function* () {
      const services = yield* Layer.build(
        DocumentTemplates.layer().pipe(
          Layer.provide(
            Layer.succeed(DocumentTemplates.CompanyTemplates, {
              find: () => Effect.succeedSome(order),
            }),
          ),
        ),
      );
      const refused = yield* Effect.flip(
        Effect.flatMap(invoice(), render).pipe(Effect.provideContext(services)),
      );
      expect(refused).toMatchObject({ code: "templates.no-template" });
    }),
  );
});
