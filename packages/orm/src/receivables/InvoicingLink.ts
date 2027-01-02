/**
 * The subscribers between invoicing and receivables: one makes receivables of
 * invoices and credit notes, and the other tells an invoice that it is paid.
 * They are in a file of their own so that a host without the invoicing module
 * need not load it. Invoicing knows nothing of receivables.
 *
 * See {@link followInvoices} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as CreditNoteEvent from "@thomasfosterau/effect-biz/invoicing/CreditNoteEvent";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Allocation from "@thomasfosterau/effect-biz/receivables/Allocation";
import * as ReceivableEvent from "@thomasfosterau/effect-biz/receivables/ReceivableEvent";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { Books } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Tuple from "effect/Tuple";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import { asSystem } from "../internal/asSystem.js";
import type { LookUp } from "../LookUp.js";
import { partiesAs } from "../party/internal/reading.js";
import { receivablesLookUp } from "./internal/lookUp.js";
import { allocateInTurn } from "./internal/inTurn.js";
import { ReceivableStore, type WithoutReceivables } from "./internal/stores.js";
import { writing } from "./internal/writing.js";

/** What this link asks of invoicing. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "receivables.follow-invoices",
  actions: [
    Invoices.actions.action("read"),
    Invoices.actions.action("record-paid"),
    CreditNotes.actions.action("read"),
  ],
};

const dependencies = Effect.all(
  {
    writing,
    invoices: Invoices.Invoices,
    creditNotes: CreditNotes.CreditNotes,
    parties: partiesAs(receivablesLookUp),
  },
  { concurrency: 1 },
);

/** A document's share of each instalment: what it comes to, in both currencies. */
const partsOf = Effect.fnUntraced(function* ({ schedule, base }: Invoice.Invoice) {
  const due = Array.filter(
    Array.map(schedule.instalments, (each, index) => ({ ...each, instalment: index + 1 })),
    ({ amount }) => !Money.isZero(amount),
  );
  if (!Array.isReadonlyArrayNonEmpty(due) || Option.isNone(base)) return [];
  const { gross } = base.value;
  const shares = yield* Effect.fromResult(
    Money.allocate(
      gross,
      Array.map(due, ({ amount }) => amount.amount),
      // It is whole minor units already, so nothing is rounded.
      Money.halfEven(gross.currency),
    ),
  );

  return Array.zipWith(due, shares, Tuple.make);
});

const follow = Effect.map(dependencies, ({ writing: books, invoices, creditNotes, parties }) => {
  const ofDocument = (entityKind: string, entityId: string) =>
    books.receivables.ofDocument({ entityKind, entityId });

  const customerOf = (customerId: Party.PartyId) =>
    Effect.map(parties.get(customerId), ({ id }) => id);

  /**
   * What is stored of an invoice's receivables, or new ones, one for each
   * instalment that is not nothing. One that is voided by now is owed by
   * nobody, and its event finds nothing to cancel.
   */
  const withInvoice = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
    const stored = yield* ofDocument(Invoice.ENTITY, invoiceId);
    if (Array.isReadonlyArrayNonEmpty(stored)) return Books.open(stored);
    const invoice = yield* asSystem(lookUp.name, "Invoices")(invoices.get(invoiceId));
    if (invoice.status !== "issued") return Books.open([]);
    const customerId = yield* customerOf(invoice.customerId);
    // An invoice that is issued has its number.
    const number = yield* Effect.orDie(Effect.fromOption(invoice.number));
    const audit = yield* Audit.created;
    return yield* Effect.reduce(
      yield* partsOf(invoice),
      () => Books.open([]),
      (all, [{ instalment, amount, dueOn }, base]) =>
        Effect.map(Id.generate(Receivable.ReceivableId), (id) =>
          Books.record(all, {
            id,
            companyId: invoice.companyId,
            customerId,
            kind: "owed",
            entityKind: Invoice.ENTITY,
            entityId: invoice.id,
            instalment,
            number,
            accountCategory: invoice.accountCategory,
            currency: invoice.currency,
            amount,
            base,
            date: invoice.date,
            dueOn,
            audit,
          }),
        ),
    );
  });

  const recordInvoice = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
    yield* books.write(yield* withInvoice(invoiceId));
  });

  /** Records a credit note, and takes it off what is left of its invoice. */
  const recordCreditNote = Effect.fnUntraced(function* (creditNoteId: CreditNote.CreditNoteId) {
    const note = yield* asSystem(lookUp.name, "CreditNotes")(creditNotes.get(creditNoteId));
    if (note.status !== "issued" || Money.isZero(note.total)) return;
    const isRecorded = Array.isReadonlyArrayNonEmpty(yield* ofDocument(CreditNote.ENTITY, note.id));
    if (isRecorded) return;
    // The invoice's own event may not have been heard yet.
    const owed = yield* withInvoice(note.invoiceId);
    const id = yield* Id.generate(Receivable.ReceivableId);
    const all = Books.record(owed, {
      id,
      companyId: note.companyId,
      customerId: yield* customerOf(note.customerId),
      kind: "credit",
      entityKind: CreditNote.ENTITY,
      entityId: note.id,
      instalment: 1,
      number: yield* Effect.orDie(Effect.fromOption(note.number)),
      accountCategory: note.accountCategory,
      currency: note.currency,
      amount: note.total,
      base: note.base.gross,
      date: note.date,
      dueOn: note.date,
      audit: yield* Audit.created,
    });
    yield* books.write(yield* allocateInTurn(all, { id, kind: "credit" }, note.date));
  });

  const cancel = Effect.fnUntraced(function* (
    entityKind: string,
    entityId: string,
    on: CalendarDate.CalendarDate,
  ) {
    const stamp = yield* Audit.stamp;
    yield* books.cancel(yield* ofDocument(entityKind, entityId), { ...stamp, on });
  });

  return { recordInvoice, recordCreditNote, cancel };
});

/**
 * Records a receivable for each instalment of an invoice once it is issued,
 * and a credit for each credit note, which it takes off what is left of its
 * invoice, the earliest due first. What is voided it cancels, from the day
 * that it was voided on.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as InvoicingLink from "@thomasfosterau/effect-biz-orm/receivables/InvoicingLink";
 * import * as ReceivablesSubscriber from "@thomasfosterau/effect-biz-orm/receivables/ReceivablesSubscriber";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   InvoicingLink.followInvoices,
 *   InvoicingLink.tellInvoices,
 *   ReceivablesSubscriber.repointMerged,
 * ]);
 * ```
 */
export const followInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutReceivables<Effect.Services<typeof dependencies> | Id.IdGenerator>>
> = Subscriber.make(
  "receivables.follow-invoices",
  [InvoiceEvent.Issued, InvoiceEvent.Voided, CreditNoteEvent.Issued, CreditNoteEvent.Voided],
  (event) =>
    Effect.flatMap(follow, ({ recordInvoice, recordCreditNote, cancel }) =>
      Match.value(event).pipe(
        Match.discriminatorsExhaustive("type")({
          [InvoiceEvent.Issued.type]: ({ payload }) => recordInvoice(payload.invoiceId),
          [InvoiceEvent.Voided.type]: ({ payload }) =>
            cancel(Invoice.ENTITY, payload.invoiceId, payload.on),
          [CreditNoteEvent.Issued.type]: ({ payload }) => recordCreditNote(payload.creditNoteId),
          [CreditNoteEvent.Voided.type]: ({ payload }) =>
            cancel(CreditNote.ENTITY, payload.creditNoteId, payload.on),
        }),
      ),
    ),
).pipe(ReceivableStore.provide);

const telling = Effect.map(
  Effect.all({ dependencies, unitOfWork: UnitOfWork.UnitOfWork }, { concurrency: 1 }),
  ({ dependencies: { writing: books, invoices, creditNotes }, unitOfWork }) => {
    const { receivables } = books;
    const asInvoicing = asSystem(lookUp.name, "Invoices");

    /** Whether something other than the invoice's own credit notes settled it. */
    const isPayment = Effect.fnUntraced(function* (
      { creditId }: Allocation.Allocation,
      invoiceId: Invoice.InvoiceId,
    ) {
      const { entityKind, entityId } = yield* receivables.get(creditId);
      if (entityKind !== CreditNote.ENTITY) return true;
      const note = yield* asSystem(
        lookUp.name,
        "CreditNotes",
      )(creditNotes.get(CreditNote.CreditNoteId.make(entityId)));

      return note.invoiceId !== invoiceId;
    });

    /** The day that the last of an invoice was settled, when a payment did some of it. */
    const paidOn = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
      const owed = yield* receivables.ofDocument({
        entityKind: Invoice.ENTITY,
        entityId: invoiceId,
      });
      // What is decided here holds only while none of them changes.
      yield* Effect.forEach(owed, receivables.hold, { concurrency: 1, discard: true });
      if (!Array.every(owed, ({ status }) => status === "settled")) return Option.none();
      const applied = Array.flatten(
        yield* Effect.forEach(owed, receivables.appliedOf, { concurrency: 1 }),
      );
      const payments = yield* Effect.filter(applied, (each) => isPayment(each, invoiceId), {
        concurrency: 1,
      });
      if (!Array.isReadonlyArrayNonEmpty(payments)) return Option.none();

      return Array.last(
        Array.sort(
          Array.map(applied, ({ on }) => on),
          O.String,
        ),
      );
    });

    return (invoiceId: Invoice.InvoiceId) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const invoice = yield* asInvoicing(invoices.get(invoiceId));
          // One that was voided meanwhile says nothing more.
          if (invoice.status !== "issued") return;
          const input = { paidOn: yield* paidOn(invoiceId) };
          yield* asInvoicing(invoices.recordPaid(invoiceId, input));
        }),
      );
  },
);

/**
 * Has each invoice say when it was paid (`invoicing.invoice.paid`), once all
 * of it is settled, and that it no longer is (`invoicing.invoice.unpaid`).
 * One that nothing but its own credit notes settled was not paid.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as InvoicingLink from "@thomasfosterau/effect-biz-orm/receivables/InvoicingLink";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(InvoicingLink.tellInvoices)); // true
 * ```
 */
export const tellInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutReceivables<Effect.Services<typeof telling>>>
> = Subscriber.make(
  "receivables.tell-invoices",
  [ReceivableEvent.Settled, ReceivableEvent.Reopened],
  ({ payload: { entityKind, entityId } }) =>
    entityKind === Invoice.ENTITY
      ? Effect.flatMap(telling, (tell) => tell(Invoice.InvoiceId.make(entityId)))
      : Effect.void,
).pipe(ReceivableStore.provide);
