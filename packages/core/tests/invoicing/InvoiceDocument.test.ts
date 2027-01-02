/** Unit: what a printed invoice and credit note leave out. */
import { layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import * as Company from "../../src/Company.ts";
import * as Country from "../../src/Country.ts";
import * as Printed from "../../src/Document.ts";
import * as Id from "../../src/Id.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as CreditNoteDocument from "../../src/invoicing/CreditNoteDocument.ts";
import * as CreditNotes from "../../src/invoicing/CreditNotes.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as InvoiceDocument from "../../src/invoicing/InvoiceDocument.ts";
import * as InvoiceDocuments from "../../src/invoicing/InvoiceDocuments.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import * as Localisation from "../../src/Localisation.ts";
import * as Money from "../../src/Money.ts";
import { as, AUD, money } from "../catalogue/fixtures.ts";
import { implementationOf, sampleOf, StandIn } from "../provider.fixtures.ts";

const services = InvoiceDocuments.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.effect(Invoices.Invoices, implementationOf<Invoices.Service>("Invoices")),
      Layer.effect(CreditNotes.CreditNotes, implementationOf<CreditNotes.Service>("CreditNotes")),
      Company.layerMemory,
      Printed.layerUnbranded,
      Localisation.layerDefault,
    ),
  ),
  Layer.provideMerge(Layer.merge(StandIn.layer, Id.layerSequential)),
);

const mark = {
  at: DateTime.makeUnsafe(0),
  by: "SECRET who",
  reason: Option.some("SECRET why"),
};

/** What an issued document has that is the company's own business. */
const withSecrets = Effect.fnUntraced(function* () {
  const { id: companyId } = yield* Company.create({
    legalName: "Renamed Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: Money.halfEven(AUD),
  });
  const line = new Document.Line({
    ...fieldsOf(yield* sampleOf(Document.Line)),
    description: "Mug",
    amount: money("5"),
    accountCategory: Option.some("SECRET account"),
    taxCategory: Option.some("SECRET category"),
    source: Option.some({
      document: { entityKind: "SECRET kind", entityId: "1" },
      lineId: "SECRET line",
    }),
  });

  return {
    companyId,
    status: "issued" as const,
    issuer: Option.some({
      legalName: "Clay Pty Ltd",
      tradingName: Option.none(),
      registrations: [],
    }),
    lines: [line],
    issued: Option.some(mark),
  };
});

layer(services, { buildPerTest: true })("a printed invoice", (it) => {
  it.effect("is from the company as it was, and says nothing of its own business", () =>
    Effect.gen(function* () {
      const { answer } = yield* StandIn;
      const documents = yield* InvoiceDocuments.InvoiceDocuments;
      const invoice = new Invoice.Invoice({
        ...fieldsOf(yield* sampleOf(Invoice.Invoice)),
        ...(yield* withSecrets()),
        credited: Option.some(money("987654.32")),
      });
      yield* Ref.set(answer, invoice);
      const printed = yield* documents.invoice(invoice.id);
      const json = yield* Schema.encodeEffect(
        Schema.fromJsonString(Schema.toCodecJson(InvoiceDocument.InvoiceDocument.schema)),
      )(printed);

      expect(printed.issuer.name).toBe("Clay Pty Ltd");
      expect(json).toContain("Mug");
      expect(json).not.toContain("SECRET");
      expect(json).not.toContain("987654");
    }).pipe(as("ana")),
  );

  it.effect("is so for a credit note too, which says why it is given", () =>
    Effect.gen(function* () {
      const { answer } = yield* StandIn;
      const documents = yield* InvoiceDocuments.InvoiceDocuments;
      const note = new CreditNote.CreditNote({
        ...fieldsOf(yield* sampleOf(CreditNote.CreditNote)),
        ...(yield* withSecrets()),
        reason: Option.some("Broken"),
      });
      yield* Ref.set(answer, note);
      const printed = yield* documents.creditNote(note.id);
      const json = yield* Schema.encodeEffect(
        Schema.fromJsonString(Schema.toCodecJson(CreditNoteDocument.CreditNoteDocument.schema)),
      )(printed);

      expect([printed.issuer.name, printed.reason]).toEqual([
        "Clay Pty Ltd",
        Option.some("Broken"),
      ]);
      expect(json).not.toContain("SECRET");
    }).pipe(as("ana")),
  );
});
