/** Unit: what the cash basis is read from, over stand-ins that answer as a store does. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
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
import type * as Page from "../../src/Page.ts";
import * as Payable from "../../src/payables/Payable.ts";
import * as Payables from "../../src/payables/Payables.ts";
import * as PaymentBatch from "../../src/payables/PaymentBatch.ts";
import * as PaymentBatches from "../../src/payables/PaymentBatches.ts";
import * as Query from "../../src/Query.ts";
import * as Rate from "../../src/Rate.ts";
import * as Allocation from "../../src/receivables/Allocation.ts";
import * as Allocations from "../../src/receivables/Allocations.ts";
import * as Receivable from "../../src/receivables/Receivable.ts";
import * as Receivables from "../../src/receivables/Receivables.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { AUD, day, decimal, money, percent } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { codeOf } from "../tax/fixtures.ts";

interface Kept {
  readonly invoices: ReadonlyArray<Invoice.Invoice>;
  readonly creditNotes: ReadonlyArray<CreditNote.CreditNote>;
  readonly bills: ReadonlyArray<Bill.Bill>;
  readonly receivables: ReadonlyArray<Receivable.Receivable>;
  readonly allocations: ReadonlyArray<Allocation.Allocation>;
  readonly payables: ReadonlyArray<Payable.Payable>;
  readonly batches: ReadonlyArray<PaymentBatch.PaymentBatch>;
}

const nothing: Kept = {
  invoices: [],
  creditNotes: [],
  bills: [],
  receivables: [],
  allocations: [],
  payables: [],
  batches: [],
};
const kept = Ref.makeUnsafe(nothing);

/** Finds among what is kept, two to a page, so that whatever reads has to ask for every page. */
const finding =
  <A extends Audit.Audited>(of: (all: Kept) => ReadonlyArray<A>) =>
  (query: Query.Query<A>, request?: Page.Request) =>
    Effect.flatMap(Ref.get(kept), (all) =>
      Effect.fromResult(Query.run(of(all), query, { ...request, limit: 2 })),
    );

const services = Layer.mergeAll(
  Layer.mock(Invoices.Invoices)({ find: finding(({ invoices }) => invoices) }),
  Layer.mock(CreditNotes.CreditNotes)({ find: finding(({ creditNotes }) => creditNotes) }),
  Layer.mock(Bills.Bills)({ find: finding(({ bills }) => bills) }),
  Layer.mock(Receivables.Receivables)({ find: finding(({ receivables }) => receivables) }),
  Layer.mock(Allocations.Allocations)({ find: finding(({ allocations }) => allocations) }),
  Layer.mock(Payables.Payables)({ find: finding(({ payables }) => payables) }),
  Layer.mock(PaymentBatches.PaymentBatches)({ find: finding(({ batches }) => batches) }),
  Authorization.layerPermissive,
).pipe(Layer.provideMerge(host));

const idOf = (kind: string, index: number) =>
  `0190a6e4-1c2d-7abc-8def-0000000${kind}${String(index).padStart(4, "0")}`;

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

const noon = (on: string) => DateTime.makeUnsafe(`${on}T12:00:00Z`);
const marked = (on: string) => ({ at: noon(on), by: "ana", reason: Option.none() });
const auditOn = (on: string) =>
  new Audit.AuditFields({ ...fieldsOf(audit), createdAt: noon(on), updatedAt: noon(on) });

const period = { from: day("2026-07-01"), to: day("2026-09-30") };
const next = { from: day("2026-10-01"), to: day("2026-12-31") };

/** What is reported of a period, of each label that has something, and what has no invoice. */
const reportOf = (terms: ActivityStatement.Terms) =>
  Effect.map(
    ActivityStatements.prepareCash(terms, { labels: { T1: ["G1"] } }),
    ({ figures, unallocated }) => ({
      figures: Array.flatMap(figures, ({ label, reported, entries }) =>
        Array.isReadonlyArrayNonEmpty(entries)
          ? [[label, BigDecimal.format(reported.amount)] as const]
          : [],
      ),
      unallocated: Array.map(unallocated, ({ amount }) => BigDecimal.format(amount.amount)),
    }),
  );

layer(services)("preparing a statement on the cash basis", (it) => {
  it.effect("reads what was paid in the quarter, and the older documents that it is of", () =>
    Effect.gen(function* () {
      const own = { companyId: yield* Tenancy.currentCompany, audit };
      const anInvoice = fieldsOf(yield* sampleOf(Invoice.Invoice));
      const aNote = fieldsOf(yield* sampleOf(CreditNote.CreditNote));
      const aReceivable = fieldsOf(yield* sampleOf(Receivable.Receivable));
      const anAllocation = fieldsOf(yield* sampleOf(Allocation.Allocation));

      const invoice = Effect.fnUntraced(function* (index: number, net: string, on: string) {
        const { tax, base } = yield* taxed(net);

        return new Invoice.Invoice({
          ...anInvoice,
          ...own,
          id: Invoice.InvoiceId.make(idOf("1", index)),
          status: "issued",
          date: day(on),
          tax: Option.some(tax),
          base: Option.some(base),
          issued: Option.some(marked(on)),
          voided: Option.none(),
        });
      });
      const receivable = (
        index: number,
        kind: Receivable.Kind,
        [entityKind, entityId]: readonly [string, string],
        on: string,
        outstanding = "0",
      ) =>
        new Receivable.Receivable({
          ...aReceivable,
          ...own,
          id: Receivable.ReceivableId.make(idOf("4", index)),
          kind,
          entityKind,
          entityId,
          date: day(on),
          dueOn: day(on),
          outstanding: money(outstanding),
          outstandingBase: money(outstanding),
          status: outstanding === "0" ? "settled" : "open",
          cancelled: Option.none(),
        });
      const allocation = (
        index: number,
        owed: number,
        credit: number,
        amount: string,
        on: string,
        undoneOn: Option.Option<string> = Option.none(),
      ) =>
        new Allocation.Allocation({
          ...anAllocation,
          companyId: own.companyId,
          audit: auditOn(on),
          id: Allocation.AllocationId.make(idOf("5", index)),
          owedId: Receivable.ReceivableId.make(idOf("4", owed)),
          creditId: Receivable.ReceivableId.make(idOf("4", credit)),
          amount: money(amount),
          base: money(amount),
          creditBase: money(amount),
          on: day(on),
          status: Option.isSome(undoneOn) ? "undone" : "applied",
          undone: Option.map(undoneOn, (when) => ({ at: noon(when), by: "ana", on: day(when) })),
        });

      yield* Ref.set(kept, {
        ...nothing,
        invoices: [
          yield* invoice(1, "1000", "2026-04-01"),
          yield* invoice(2, "500", "2026-08-01"),
          yield* invoice(3, "300", "2026-08-02"),
        ],
        creditNotes: [
          new CreditNote.CreditNote({
            ...aNote,
            ...own,
            ...(yield* taxed("200")),
            id: CreditNote.CreditNoteId.make(idOf("2", 1)),
            invoiceId: Invoice.InvoiceId.make(idOf("1", 1)),
            status: "issued",
            date: day("2026-08-05"),
            issued: Option.some(marked("2026-08-05")),
            voided: Option.none(),
          }),
        ],
        receivables: [
          receivable(1, "owed", ["Invoice", idOf("1", 1)], "2026-04-01"),
          receivable(2, "owed", ["Invoice", idOf("1", 2)], "2026-08-01"),
          receivable(3, "owed", ["Invoice", idOf("1", 3)], "2026-08-02", "330"),
          receivable(4, "credit", ["CreditNote", idOf("2", 1)], "2026-08-05"),
          receivable(5, "credit", ["CustomerPayment", idOf("3", 1)], "2026-04-20"),
          receivable(6, "credit", ["CustomerPayment", idOf("3", 2)], "2026-09-30", "70"),
          // It was paid back 110 of the credit note, and the rest went to the second invoice.
          receivable(7, "owed", ["CustomerPayment", idOf("3", 3)], "2026-08-20"),
          receivable(8, "credit", ["CustomerPayment", idOf("3", 4)], "2026-08-03", "330"),
        ],
        allocations: [
          allocation(1, 1, 5, "1100", "2026-04-20"),
          allocation(2, 7, 4, "110", "2026-08-20"),
          allocation(3, 2, 4, "110", "2026-08-21"),
          // Received on the last day of the quarter, and set against the invoice after it.
          allocation(4, 2, 6, "440", "2026-10-03"),
          allocation(5, 3, 8, "330", "2026-08-03", Option.some("2026-10-05")),
        ],
      });

      // The two invoices of August were paid 440 and 330, and 110 by the credit. All 220 of the credit note was used.
      expect(yield* reportOf(period)).toEqual({
        figures: [
          ["G1", "880"],
          ["1A", "80"],
          ["1B", "20"],
        ],
        unallocated: ["70", "330"],
      });
      // The bounced payment is given back, of an invoice whose payment was in the quarter before.
      expect((yield* reportOf(next)).figures).toEqual([["1B", "30"]]);
      // What was set against its invoice after the quarter was lodged is its sale still.
      const { missed } = yield* ActivityStatements.prepareCash(
        { ...next, previousLodgedAt: noon("2026-10-01") },
        { labels: { T1: ["G1"] } },
      );
      expect(Array.map(missed, ({ document, on }) => [document.entityId, on])).toEqual([
        [idOf("1", 2), "2026-09-30"],
      ]);
    }).pipe(inCompany),
  );

  it.effect("reads what bills were paid, and what puts right one that was voided after", () =>
    Effect.gen(function* () {
      const own = { companyId: yield* Tenancy.currentCompany, audit };
      const aBill = fieldsOf(yield* sampleOf(Bill.Bill));
      const aPayable = fieldsOf(yield* sampleOf(Payable.Payable));
      const aBatch = fieldsOf(yield* sampleOf(PaymentBatch.PaymentBatch));
      const aPayment = Array.headNonEmpty(aBatch.payments);
      const anItem = Array.headNonEmpty(aPayment.items);

      const bill = Effect.fnUntraced(function* (index: number, kind: Bill.Kind, net: string) {
        return new Bill.Bill({
          ...aBill,
          ...own,
          ...(yield* taxed(net)),
          id: Bill.BillId.make(idOf("1", index)),
          kind,
          status: "approved",
          date: day("2026-07-01"),
          approved: Option.some(marked("2026-07-01")),
          voided: Option.none(),
        });
      });
      const payableId = (index: number) => Payable.PayableId.make(idOf("2", index));
      const batchId = (index: number) => Payable.PaymentBatchId.make(idOf("3", index));
      const payable = (
        index: number,
        kind: Payable.Kind,
        [entityKind, entityId]: readonly [string, string],
        settlements: ReadonlyArray<
          readonly [batch: number, amount: string, on: string, returned?: string]
        >,
      ) =>
        new Payable.Payable({
          ...aPayable,
          ...own,
          id: payableId(index),
          kind,
          entityKind,
          entityId,
          settlements: Option.liftPredicate(Array.isReadonlyArrayNonEmpty)(
            Array.map(settlements, ([batch, amount, on, returned]) => ({
              batchId: batchId(batch),
              paymentId: Payable.PaymentId.make(idOf("6", batch)),
              amount: money(amount),
              base: money(amount),
              on: day(on),
              returnedOn: Option.map(Option.fromUndefinedOr(returned), (when) => day(when)),
            })),
          ),
        });
      const paying = (
        index: number,
        on: string,
        items: Array.NonEmptyReadonlyArray<number>,
        changedOn = on,
      ) =>
        new PaymentBatch.PaymentBatch({
          ...aBatch,
          companyId: own.companyId,
          audit: auditOn(changedOn),
          id: batchId(index),
          status: "completed",
          completed: Option.some({ at: noon(on), by: "ana" }),
          payments: [
            {
              ...aPayment,
              on: Option.some(day(changedOn)),
              items: Array.map(items, (each) => ({ ...anItem, payableId: payableId(each) })),
            },
          ],
        });

      yield* Ref.set(kept, {
        ...nothing,
        bills: [
          yield* bill(1, "bill", "1000"),
          yield* bill(2, "bill", "500"),
          yield* bill(3, "credit", "100"),
          yield* bill(4, "bill", "70"),
        ],
        payables: [
          payable(1, "owed", ["Bill", idOf("1", 1)], [[1, "1100", "2026-07-10"]]),
          // The first was voided once it was paid, so the supplier owes that, and the second bill takes it.
          payable(2, "credit", ["Payable", payableId(1)], [[2, "1100", "2026-10-10"]]),
          payable(3, "owed", ["Bill", idOf("1", 2)], [[1, "550", "2026-07-10", "2026-10-12"]]),
          payable(4, "credit", ["Bill", idOf("1", 3)], [[2, "110", "2026-10-10"]]),
          payable(5, "owed", ["ExpenseClaim", idOf("7", 1)], [[1, "40", "2026-07-10"]]),
          payable(6, "owed", ["Bill", idOf("1", 4)], []),
        ],
        batches: [
          paying(1, "2026-07-10", [1, 3, 5], "2026-10-12"),
          paying(2, "2026-10-10", [2, 4]),
        ],
      });

      const label = (terms: ActivityStatement.Terms) =>
        Effect.map(reportOf(terms), ({ figures }) => figures);
      // 100 and 50 of the two bills.
      expect(yield* label(period)).toEqual([
        ["G1", "1650"],
        ["1B", "150"],
      ]);
      // 100 of the voided one, 50 of the payment that came back, and 10 of the supplier's credit.
      expect(yield* label(next)).toEqual([["1A", "160"]]);
    }).pipe(inCompany),
  );
});
