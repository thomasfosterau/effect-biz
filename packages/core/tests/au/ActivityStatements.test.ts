/** Unit: which documents are read for an activity statement, from stand-ins that answer as a store does. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as ActivityStatement from "../../src/au/ActivityStatement.ts";
import * as ActivityStatements from "../../src/au/ActivityStatements.ts";
import * as Authorization from "../../src/Authorization.ts";
import * as Bill from "../../src/bills/Bill.ts";
import * as Bills from "../../src/bills/Bills.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as CreditNotes from "../../src/invoicing/CreditNotes.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import * as Query from "../../src/Query.ts";
import * as Rate from "../../src/Rate.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { AUD, company, day, decimal, money, percent } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { codeOf } from "../tax/fixtures.ts";

interface Kept {
  readonly invoices: ReadonlyArray<Invoice.Invoice>;
  readonly creditNotes: ReadonlyArray<CreditNote.CreditNote>;
  readonly bills: ReadonlyArray<Bill.Bill>;
}

const kept = Ref.makeUnsafe<Kept>({ invoices: [], creditNotes: [], bills: [] });

// One to a page, so that whatever reads has to ask for every page.
const services = Layer.mergeAll(
  Layer.mock(Invoices.Invoices)({
    find: (query, request) =>
      Effect.flatMap(Ref.get(kept), ({ invoices }) =>
        Effect.fromResult(Query.run(invoices, query, { ...request, limit: 1 })),
      ),
  }),
  Layer.mock(CreditNotes.CreditNotes)({
    find: (query, request) =>
      Effect.flatMap(Ref.get(kept), ({ creditNotes }) =>
        Effect.fromResult(Query.run(creditNotes, query, { ...request, limit: 1 })),
      ),
  }),
  Layer.mock(Bills.Bills)({
    find: (query, request) =>
      Effect.flatMap(Ref.get(kept), ({ bills }) =>
        Effect.fromResult(Query.run(bills, query, { ...request, limit: 1 })),
      ),
  }),
  Authorization.layerPermissive,
).pipe(Layer.provideMerge(host));

const idOf = (kind: number, index: number) => `0190a6e4-1c2d-7abc-8def-0000000${kind}000${index}`;

/** The tax on an amount, under a code that the labels of a case know. */
const taxed = (net: string) =>
  Effect.fromResult(
    Calculation.calculate(
      [{ id: "1", amount: money(net), code: codeOf(1), percentage: percent("10") }],
      { currency: AUD, isTaxInclusive: false, basis: "document", mode: "half-from-zero" },
    ),
  ).pipe(
    Effect.flatMap((tax) =>
      Effect.map(
        Effect.fromResult(
          Conversion.convert(
            tax,
            new ExchangeRate.ExchangeRate({
              from: AUD,
              to: AUD,
              rate: new Rate.Rate({ value: decimal("1") }),
              on: day("2026-07-01"),
              source: "test",
            }),
            "half-from-zero",
          ),
        ),
        (base) => ({ tax, base }),
      ),
    ),
  );

const at = (moment: string) => ({
  at: DateTime.makeUnsafe(moment),
  by: "ana",
  reason: Option.none(),
});

const shared = Effect.fnUntraced(function* () {
  return { companyId: yield* Tenancy.currentCompany, audit };
});

layer(services)("preparing an activity statement", (it) => {
  it.effect("reads the quarter's documents, and the older ones that changed in it", () =>
    Effect.gen(function* () {
      const own = yield* shared();
      const anInvoice = fieldsOf(yield* sampleOf(Invoice.Invoice));
      const aNote = fieldsOf(yield* sampleOf(CreditNote.CreditNote));
      const aBill = fieldsOf(yield* sampleOf(Bill.Bill));
      const invoice = Effect.fnUntraced(function* (index: number, net: string, on: string) {
        const { tax, base } = yield* taxed(net);

        return new Invoice.Invoice({
          ...anInvoice,
          ...own,
          id: Invoice.InvoiceId.make(idOf(1, index)),
          status: "issued",
          date: day(on),
          tax: Option.some(tax),
          base: Option.some(base),
          issued: Option.some(at(`${on}T02:00:00Z`)),
          voided: Option.none(),
        });
      });
      const bill = Effect.fnUntraced(function* (
        index: number,
        net: string,
        on: string,
        voided: Option.Option<string> = Option.none(),
      ) {
        return new Bill.Bill({
          ...aBill,
          ...own,
          ...(yield* taxed(net)),
          id: Bill.BillId.make(idOf(3, index)),
          kind: "bill",
          status: Option.isSome(voided) ? "voided" : "approved",
          date: day(on),
          approved: Option.some(at(`${on}T02:00:00Z`)),
          voided: Option.map(voided, at),
        });
      });
      const sold = yield* invoice(2, "500", "2026-08-01");
      const others = new Invoice.Invoice({
        ...fieldsOf(sold),
        id: Invoice.InvoiceId.make(idOf(1, 3)),
        companyId: company,
      });
      const old = yield* invoice(1, "1000", "2026-04-01");
      yield* Ref.set(kept, {
        invoices: [old, sold, others, yield* invoice(4, "90", "2026-04-02")],
        creditNotes: [
          new CreditNote.CreditNote({
            ...aNote,
            ...own,
            ...(yield* taxed("200")),
            id: CreditNote.CreditNoteId.make(idOf(2, 1)),
            invoiceId: old.id,
            status: "issued",
            date: day("2026-07-05"),
            issued: Option.some(at("2026-07-05T02:00:00Z")),
            voided: Option.none(),
          }),
        ],
        bills: [
          // Voided on the last day of June in Greenwich, which in Sydney is the first of July.
          yield* bill(1, "300", "2026-05-01", Option.some("2026-06-30T20:00:00Z")),
          yield* bill(2, "70", "2026-09-30"),
          yield* bill(3, "40", "2026-10-01"),
        ],
      });
      const statement = yield* ActivityStatements.prepare(
        { from: day("2026-07-01"), to: day("2026-09-30") },
        { labels: { T1: ["G1"] } },
      );
      const reported = (label: ActivityStatement.Label) =>
        BigDecimal.format(ActivityStatement.figure(statement, label).reported.amount);
      // 50 of the sale and 30 of the voided bill; 7 of the bill and 20 of the credit note.
      expect([reported("1A"), reported("1B")]).toEqual(["80", "27"]);
      const { entries } = ActivityStatement.figure(statement, "1B");
      expect(Array.map(entries, ({ document, on }) => [document.entityId, on])).toEqual([
        [idOf(2, 1), "2026-07-05"],
        [idOf(3, 2), "2026-09-30"],
      ]);

      // What came after the one before was lodged is read from further back.
      const late = yield* ActivityStatements.prepare(
        {
          from: day("2026-07-01"),
          to: day("2026-09-30"),
          previousLodgedAt: DateTime.makeUnsafe("2026-04-02T01:00:00Z"),
        },
        { labels: { T1: ["G1"] } },
      );
      expect(Array.map(late.missed, ({ document }) => document.entityId)).toEqual([idOf(1, 4)]);
    }).pipe(inCompany),
  );
});
