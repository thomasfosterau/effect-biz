/** Unit: what the ledger says of an invoice, with a stand-in for the invoices and a ledger in memory. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as BizError from "../../src/BizError.ts";
import * as Company from "../../src/Company.ts";
import * as Currency from "../../src/Currency.ts";
import * as Dispatcher from "../../src/Dispatcher.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import type { Decided } from "../../src/internal/service.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as CreditRules from "../../src/invoicing/internal/creditRules.ts";
import * as Rules from "../../src/invoicing/internal/rules.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as CreditNotes from "../../src/invoicing/CreditNotes.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as InvoicePostings from "../../src/invoicing/InvoicePostings.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import * as LedgerLink from "../../src/invoicing/LedgerLink.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Outbox from "../../src/Outbox.ts";
import * as Rate from "../../src/Rate.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import * as TaxAccounts from "../../src/tax/TaxAccounts.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { AUD, day, decimal, money, percent } from "../catalogue/fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { codeOf } from "../tax/fixtures.ts";

/** The invoice that the stand-in answers with. */
const kept = Ref.makeUnsafe(Option.none<Invoice.Invoice>());

/** The credit note that the stand-in answers with. */
const keptNote = Ref.makeUnsafe(Option.none<CreditNote.CreditNote>());

const ledger = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(CreditNotes.CreditNotes)({
        get: (id) =>
          Effect.flatMap(Ref.get(keptNote), (note) =>
            Effect.fromOption(note, () => new BizError.NotFound({ entity: CreditNote.ENTITY, id })),
          ),
      }),
      Layer.mock(Invoices.Invoices)({
        get: (id) =>
          Effect.flatMap(Ref.get(kept), (invoice) =>
            Effect.fromOption(invoice, () => new BizError.NotFound({ entity: Invoice.ENTITY, id })),
          ),
      }),
      Authorization.layerPermissive,
    ),
  ),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

/** A ledger that does not find journals by the key they were recorded with. */
const keyless = Layer.effect(
  Journals.Journals,
  Effect.map(Journals.Journals, (journals) => ({
    ...journals,
    find: () => Effect.fail(new BizError.Unsupported({ service: "Journals", feature: "keys" })),
  })),
);

const record = (kind: string, id: string, events: Decided<unknown>["events"]) =>
  UnitOfWork.transaction(
    Effect.forEach(events, (event) => EventRecorder.record(event({ kind, id, version: 1 })), {
      concurrency: 1,
      discard: true,
    }),
  );

/** Has the stand-in keep an invoice, and records what happened to it. */
const keep = ({ next, events }: Decided<Invoice.Invoice>) =>
  Effect.andThen(Ref.set(kept, Option.some(next)), record(Invoice.ENTITY, next.id, events));

/** Has the stand-in keep a credit note, and records what happened to it. */
const keepNote = ({ next, events }: Decided<CreditNote.CreditNote>) =>
  Effect.andThen(Ref.set(keptNote, Option.some(next)), record(CreditNote.ENTITY, next.id, events));

/** Has the stand-in keep an invoice for an amount, in dollars or at a rate to them, and says that it was issued. */
const issue = Effect.fnUntraced(function* (amount: string, currency = AUD, to = "1") {
  const companyId = yield* Tenancy.currentCompany;
  const line = new Document.Line({
    ...fieldsOf(yield* sampleOf(Document.Line)),
    amount: money(amount, currency),
    accountCategory: Option.some("goods"),
  });
  const tax = yield* Effect.fromResult(
    Calculation.calculate(
      [{ id: line.id, amount: line.amount, code: codeOf(1), percentage: percent("10") }],
      { currency, isTaxInclusive: false, basis: "line", mode: "half-from-zero" },
    ),
  );
  const rate = new ExchangeRate.ExchangeRate({
    from: currency,
    to: AUD,
    rate: new Rate.Rate({ value: decimal(to) }),
    on: day("2026-06-30"),
    source: "test",
  });
  const base = yield* Effect.fromResult(Conversion.convert(tax, rate, "half-from-zero"));
  const invoice = Rules.derived({
    ...fieldsOf(yield* sampleOf(Invoice.Invoice)),
    companyId,
    currency,
    lines: [line],
    tax: Option.some(tax),
    total: tax.gross,
    base: Option.some(base),
    credited: Option.none(),
    paidOn: Option.none(),
    voided: Option.none(),
  });
  const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
  const decided = Rules.issued(invoice, yield* Company.get(companyId), {
    accountCategory: invoice.accountCategory,
    billTo: invoice.billTo,
    lines: invoice.lines,
    date: day("2026-06-30"),
    dueOn: day("2026-06-30"),
    schedule: invoice.schedule,
    total: tax.gross,
    number: NumberSequence.DocumentNumber.make("INV-1"),
    tax,
    base,
    issued: mark,
  });
  yield* keep(decided);

  return { invoice: decided.next, billed: InvoicePostings.billedOf(decided.next) };
});

/** Has the stand-in keep a credit note for all of an invoice, and says that it was issued. */
const creditAll = Effect.fnUntraced(function* (invoice: Invoice.Invoice) {
  const document = yield* Effect.fromOption(CreditRules.documentOf(invoice));
  const from = { invoice, document, earlier: [], mode: "half-from-zero" } as const;
  const credit = yield* Effect.fromResult(
    Result.flatMap(CreditRules.linesOf(from, Option.none()), (lines) =>
      CreditRules.settle(from, lines),
    ),
  );
  const draft = CreditRules.creditNoteOf({
    ...fieldsOf(yield* sampleOf(CreditNote.CreditNote)),
    ...credit,
    companyId: invoice.companyId,
    currency: invoice.currency,
    voided: Option.none(),
  });
  const decided = CreditRules.creditIssued(draft, yield* Company.get(invoice.companyId), {
    ...credit,
    date: day("2026-07-01"),
    number: NumberSequence.DocumentNumber.make("CN-1"),
    issued: { ...(yield* sampleOf(Document.Mark)), reason: Option.none() },
  });
  yield* keepNote(decided);

  return decided.next;
});

/** What is left on each account: debits less credits. */
const leftOver = Effect.map(
  Balances.Balances.use(({ trialBalance }) => trialBalance({ asAt: day("2026-07-31") })),
  ({ rows }) =>
    Array.map(rows, ({ code, debit, credit }) => [
      code,
      BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
    ]),
);

/** What the ledger says of an invoice: how far it is, and how many journals it has. */
const postingOf = Effect.fnUntraced(function* (invoice: InvoicePostings.Posted) {
  const { postingOf: ask } = yield* InvoicePostings.InvoicePostings;
  const { status, journalIds } = yield* ask(invoice);

  return [status, journalIds.length];
});

/** An account for everything that is posted. */
const mapAccounts = Effect.fnUntraced(function* () {
  const needs = [...LedgerLink.needs, ...TaxAccounts.needs.slice(0, 1)];
  const rules = yield* Effect.forEach(
    needs,
    ({ purpose, kinds }) =>
      Effect.map(newAccount(purpose, kinds[0]), ({ id: accountId }) => ({ purpose, accountId })),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) => mappings.set({ rules }));
});

layer(LedgerLink.layerPostings.pipe(Layer.provideMerge(ledger)), { buildPerTest: true })(
  "an invoice in the ledger",
  (it) => {
    it.effect("is posted as it was checked, and taken back", () =>
      inCompany(
        Effect.gen(function* () {
          const outbox = yield* Outbox.Outbox;
          const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postInvoices], {
            maxAttempts: 1,
          });
          const { invoice, billed } = yield* issue("100");
          const check = InvoicePostings.InvoicePostings.use((postings) =>
            Effect.flatMap(Effect.fromOption(billed), postings.check),
          );
          expect(yield* Effect.flip(check)).toMatchObject({
            code: "ledger.account-mapping-missing",
          });
          yield* mapAccounts();
          yield* check;
          expect(yield* postingOf(invoice)).toEqual(["waiting", 0]);
          yield* dispatcher.drain;
          expect(yield* postingOf(invoice)).toEqual(["posted", 1]);
          expect(yield* leftOver).toEqual([
            ["invoicing.receivable", "110"],
            ["invoicing.revenue", "-100"],
            ["tax.collected", "-10"],
          ]);

          const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
          const on = { given: Option.none(), today: day("2026-07-01") };
          const voided = yield* Effect.fromResult(Rules.voided(invoice, mark, on));
          yield* keep(voided);
          yield* dispatcher.drain;
          expect(yield* outbox.deadLetters).toEqual([]);
          expect(yield* postingOf(voided.next)).toEqual(["posted", 2]);
          expect(yield* leftOver).toEqual([]);
        }),
      ),
    );

    it.effect("in another currency is taken off again by a credit note, until that is voided", () =>
      inCompany(
        Effect.gen(function* () {
          const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postInvoices], {
            maxAttempts: 1,
          });
          yield* mapAccounts();
          const { invoice } = yield* issue("100", Currency.make("USD"), "1.5377");
          yield* dispatcher.drain;
          const billed = yield* leftOver;
          expect(billed).toEqual([
            ["invoicing.receivable", "169.15"],
            ["invoicing.revenue", "-153.77"],
            ["tax.collected", "-15.38"],
          ]);
          const note = yield* creditAll(invoice);
          expect(yield* postingOf(note)).toEqual(["waiting", 0]);
          yield* dispatcher.drain;
          expect(yield* postingOf(note)).toEqual(["posted", 1]);
          expect(yield* leftOver).toEqual([]);
          const mark = { ...(yield* sampleOf(Document.Mark)), reason: Option.none() };
          const on = { given: Option.none(), today: day("2026-07-02") };
          const voided = yield* Effect.fromResult(CreditRules.creditVoided(note, mark, on));
          yield* keepNote(voided);
          yield* dispatcher.drain;
          expect(yield* postingOf(voided.next)).toEqual(["posted", 2]);
          expect(yield* leftOver).toEqual(billed);
        }),
      ),
    );

    it.effect("says what became of one that nobody is still to post", () =>
      inCompany(
        Effect.gen(function* () {
          const outbox = yield* Outbox.Outbox;
          const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postInvoices], {
            maxAttempts: 1,
          });
          const { invoice } = yield* issue("100");
          yield* dispatcher.drain;
          expect(yield* postingOf(invoice)).toEqual(["refused", 0]);
          yield* Effect.forEach(yield* outbox.deadLetters, outbox.discard, { concurrency: 1 });
          expect(yield* postingOf(invoice)).toEqual(["none", 0]);
          const { invoice: free } = yield* issue("0");
          yield* dispatcher.drain;
          expect(yield* outbox.deadLetters).toEqual([]);
          expect(yield* postingOf(free)).toEqual(["none", 0]);
        }),
      ),
    );
  },
);

const overKeyless = LedgerLink.layerPostings.pipe(
  Layer.provide(keyless),
  Layer.provideMerge(ledger),
);

layer(overKeyless, { buildPerTest: true })("an invoice in a ledger without keys", (it) => {
  it.effect("is posted once nobody is still to post it", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { invoice } = yield* issue("100");
        expect(yield* postingOf(invoice)).toEqual(["waiting", 0]);
        const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postInvoices]);
        yield* dispatcher.drain;
        expect(yield* postingOf(invoice)).toEqual(["posted", 0]);
      }),
    ),
  );
});
