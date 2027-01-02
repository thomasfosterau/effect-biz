/** What settled a company's documents, from its receivables and payables: what the cash basis is worked out from. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Bill from "../../bills/Bill.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as EntityRef from "../../EntityRef.js";
import { everyPage } from "../../internal/service.js";
import * as CreditNote from "../../invoicing/CreditNote.js";
import type * as CreditNotes from "../../invoicing/CreditNotes.js";
import * as Invoice from "../../invoicing/Invoice.js";
import * as Money from "../../Money.js";
import * as Payable from "../../payables/Payable.js";
import * as Payables from "../../payables/Payables.js";
import * as PaymentBatch from "../../payables/PaymentBatch.js";
import * as PaymentBatches from "../../payables/PaymentBatches.js";
import type * as Allocation from "../../receivables/Allocation.js";
import * as Allocations from "../../receivables/Allocations.js";
import * as CustomerPayment from "../../receivables/CustomerPayment.js";
import type * as Receivable from "../../receivables/Receivable.js";
import * as Receivables from "../../receivables/Receivables.js";
import type * as Tenancy from "../../Tenancy.js";
import type * as ActivityStatement from "../ActivityStatement.js";
import { referTo } from "./supplies.js";

type Settlement = ActivityStatement.Settlement;

/** Ids to ask for at once. */
const batch = 200;

/** Everything that some ids find, asked for some at a time, each id once. */
export const everyOf = <Id, A, E, R>(
  ids: ReadonlyArray<Id>,
  find: (ids: ReadonlyArray<Id>) => Effect.Effect<ReadonlyArray<A>, E, R>,
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.map(
    Effect.forEach(Array.chunksOf(Array.dedupe(ids), batch), find, { concurrency: 1 }),
    Array.flatten,
  );

const byId = <A extends { readonly id: string }>(items: ReadonlyArray<A>): ReadonlyArray<A> =>
  Array.dedupeWith(items, (one, other) => one.id === other.id);

const indexed = <A extends { readonly id: string }>(
  items: ReadonlyArray<A>,
): HashMap.HashMap<string, A> =>
  HashMap.fromIterable(Array.map(items, (each) => [each.id, each] as const));

const isOnOrBefore = O.isLessThanOrEqualTo(O.String);
const later = O.max<CalendarDate.CalendarDate>(O.String);

/** From which day something is to be found that may count, and to which. */
export interface Window {
  readonly since: CalendarDate.CalendarDate;
  readonly to: CalendarDate.CalendarDate;
}

/** An allocation, and both of what it joins. */
interface Joined {
  readonly allocation: Allocation.Allocation;
  readonly owed: Receivable.Receivable;
  readonly credit: Receivable.Receivable;
}

const documentOf = ({ entityKind, entityId }: Receivable.Receivable) =>
  referTo(entityKind, entityId);

const idsOf = (kind: Receivable.Kind, some: ReadonlyArray<Receivable.Receivable>) =>
  Array.flatMap(some, (each) => (each.kind === kind ? [each.id] : []));

const entitiesOf = (entityKind: string, some: ReadonlyArray<Receivable.Receivable>) =>
  Array.dedupe(
    Array.flatMap(some, (each) => (each.entityKind === entityKind ? [each.entityId] : [])),
  );

/** What an allocation settled of each of the two, where it is an invoice or a credit note. */
const settledBy = ({ allocation, owed, credit }: Joined): ReadonlyArray<Settlement> => {
  // Money counts on the day it moved, and a credit that is used for an invoice on the day it is.
  const on = Option.match(
    Array.findFirst([owed, credit], ({ entityKind }) => entityKind === CustomerPayment.ENTITY),
    { onNone: () => allocation.on, onSome: ({ date }) => date },
  );
  const settling = {
    on,
    at: allocation.audit.createdAt,
    undone: Option.map(allocation.undone, ({ at, on: day }) => ({ at, on: later(day, on) })),
  };

  return [
    ...(owed.entityKind === Invoice.ENTITY
      ? [
          {
            ...settling,
            document: documentOf(owed),
            by: documentOf(credit),
            amount: allocation.base,
          },
        ]
      : []),
    ...(credit.entityKind === CreditNote.ENTITY
      ? [
          {
            ...settling,
            document: documentOf(credit),
            by: documentOf(owed),
            amount: allocation.creditBase,
          },
        ]
      : []),
  ];
};

/**
 * What settled the company's invoices and credit notes that something of the
 * window did, from the first, with the credit notes that it takes to tell.
 */
export const ofSales = Effect.fnUntraced(function* (
  companyId: Tenancy.CompanyId,
  { since, to }: Window,
  creditNotes: CreditNotes.Service,
) {
  const receivables = yield* Receivables.Receivables;
  const allocations = yield* Allocations.Allocations;
  const date = { gte: since, lte: to };
  const findAllocations = (query: Allocation.AllocationQuery) =>
    everyPage((page) =>
      allocations.find({ ...query, eq: { ...query.eq, companyId }, archived: "include" }, page),
    );
  const findReceivables = (query: Receivable.ReceivableQuery) =>
    everyPage((page) =>
      receivables.find({ ...query, eq: { ...query.eq, companyId }, archived: "include" }, page),
    );
  const notesOf = (ids: ReadonlyArray<string>) =>
    everyOf(
      Array.map(ids, (id) => CreditNote.CreditNoteId.make(id)),
      (some) =>
        everyPage((page) =>
          creditNotes.find({ eq: { companyId }, in: { id: some }, archived: "include" }, page),
        ),
    );

  const moved = yield* findReceivables({
    eq: { entityKind: CustomerPayment.ENTITY },
    range: { date },
  });
  const touching = byId([
    ...(yield* everyOf(idsOf("credit", moved), (creditId) =>
      findAllocations({ in: { creditId } }),
    )),
    ...(yield* everyOf(idsOf("owed", moved), (owedId) => findAllocations({ in: { owedId } }))),
    ...(yield* findAllocations({ range: { on: date } })),
    // Which day one was undone on can't be asked for.
    ...Array.filter(yield* findAllocations({ eq: { status: "undone" } }), ({ undone }) =>
      Option.exists(undone, ({ on }) => isOnOrBefore(since, on) && isOnOrBefore(on, to)),
    ),
  ]);
  const receivablesOf = (some: ReadonlyArray<Allocation.Allocation>) =>
    everyOf(
      Array.flatMap(some, ({ owedId, creditId }) => [owedId, creditId]),
      (id) => findReceivables({ in: { id } }),
    );

  const touched = yield* receivablesOf(touching);
  const noteIds = entitiesOf(CreditNote.ENTITY, touched);
  const invoiceIds = Array.dedupe([
    ...entitiesOf(Invoice.ENTITY, touched),
    ...Array.map(yield* notesOf(noteIds), ({ invoiceId }) => invoiceId),
  ]);
  const wanted = Array.appendAll(invoiceIds, noteIds);
  const own = yield* everyOf(wanted, (entityId) => findReceivables({ in: { entityId } }));
  const all = byId([
    ...(yield* everyOf(idsOf("owed", own), (owedId) => findAllocations({ in: { owedId } }))),
    ...(yield* everyOf(idsOf("credit", own), (creditId) => findAllocations({ in: { creditId } }))),
  ]);
  const joined = yield* receivablesOf(all);
  const found = indexed(joined);
  const settlements = Array.filter(
    Array.flatMap(all, (allocation) =>
      Option.match(
        Option.all({
          owed: HashMap.get(found, allocation.owedId),
          credit: HashMap.get(found, allocation.creditId),
        }),
        { onNone: () => [], onSome: (two) => settledBy({ allocation, ...two }) },
      ),
    ),
    // The other side of what settled one of them may be a document that not all is known of.
    ({ document }) => Array.contains(wanted, document.entityId),
  );

  return {
    settlements,
    invoiceIds: Array.map(invoiceIds, (id) => Invoice.InvoiceId.make(id)),
    creditNotes: yield* notesOf(entitiesOf(CreditNote.ENTITY, joined)),
    unallocated: Array.flatMap(
      yield* findReceivables({
        eq: { entityKind: CustomerPayment.ENTITY, kind: "credit", status: "open" },
        range: { date: { lte: to } },
      }),
      ({ entityKind, entityId, date: on, outstandingBase: amount }) => [
        { document: referTo(entityKind, entityId), on, amount },
      ],
    ),
  };
});

/** What payments took of a payable, and what came back: below zero where it takes off its bill. */
const settledOf = (
  payable: Payable.Payable,
  document: EntityRef.EntityRef,
  sign: 1 | -1,
  batches: HashMap.HashMap<string, PaymentBatch.PaymentBatch>,
): ReadonlyArray<Settlement> =>
  Array.flatMap(
    Option.getOrElse(payable.settlements, () => Array.empty<Payable.Settlement>()),
    ({ batchId, base, on, returnedOn }) =>
      Array.map(Option.toArray(HashMap.get(batches, batchId)), ({ completed, audit }) => ({
        document,
        by: referTo(PaymentBatch.ENTITY, batchId),
        on,
        at: Option.match(completed, { onNone: () => audit.updatedAt, onSome: ({ at }) => at }),
        amount: sign === 1 ? base : Money.make(BigDecimal.negate(base.amount), base.currency),
        // Once a batch is completed, all that changes it is a payment that comes back.
        undone: Option.map(returnedOn, (day) => ({ at: audit.updatedAt, on: day })),
      })),
  );

/** What settled the company's bills that something of the window did, from the first. */
export const ofPurchases = Effect.fnUntraced(function* (
  companyId: Tenancy.CompanyId,
  { since }: Window,
) {
  const payables = yield* Payables.Payables;
  const batches = yield* PaymentBatches.PaymentBatches;
  const findPayables = (query: Payable.PayableQuery) =>
    everyPage((page) =>
      payables.find({ ...query, eq: { ...query.eq, companyId }, archived: "include" }, page),
    );

  // The day that one was paid on can't be asked for.
  const completed = yield* everyPage((page) =>
    batches.find({ eq: { companyId, status: "completed" }, archived: "include" }, page),
  );
  const paid = yield* everyOf(
    Array.flatMap(completed, ({ payments }) =>
      Array.flatMap(payments, ({ on, items }) =>
        Option.exists(on, (day) => isOnOrBefore(since, day))
          ? Array.map(items, ({ payableId }) => payableId)
          : [],
      ),
    ),
    (id) => findPayables({ in: { id } }),
  );

  /** The bills that payables are of. What puts right a payable that was cancelled names that one. */
  const billsOf = (
    some: ReadonlyArray<Payable.Payable>,
  ): Effect.Effect<
    ReadonlyArray<string>,
    Effect.Error<ReturnType<typeof findPayables>>,
    Effect.Services<ReturnType<typeof findPayables>>
  > => {
    const of = (kind: string) =>
      Array.flatMap(some, ({ entityKind, entityId }) => (entityKind === kind ? [entityId] : []));
    const others = of(Payable.ENTITY);
    return Array.isReadonlyArrayNonEmpty(others)
      ? Effect.map(
          Effect.flatMap(
            everyOf(
              Array.map(others, (id) => Payable.PayableId.make(id)),
              (id) => findPayables({ in: { id } }),
            ),
            billsOf,
          ),
          Array.appendAll(of(Bill.ENTITY)),
        )
      : Effect.succeed(of(Bill.ENTITY));
  };
  const known = indexed(completed);

  /** What settled some payables of bills, and whatever put them right. */
  const settling = (
    some: ReadonlyArray<{
      readonly payable: Payable.Payable;
      readonly document: EntityRef.EntityRef;
      /** Whether its bill was something owed, or a credit. */
      readonly of: Payable.Kind;
    }>,
  ): Effect.Effect<
    ReadonlyArray<Settlement>,
    Effect.Error<ReturnType<typeof findPayables>>,
    Effect.Services<ReturnType<typeof findPayables>>
  > =>
    Effect.gen(function* () {
      if (!Array.isReadonlyArrayNonEmpty(some)) return [];
      const ids: ReadonlyArray<string> = Array.map(some, ({ payable }) => payable.id);
      const righting = yield* everyOf(ids, (entityId) =>
        findPayables({ eq: { entityKind: Payable.ENTITY }, in: { entityId } }),
      );
      const rest = yield* settling(
        Array.flatMap(righting, (payable) =>
          Array.flatMap(some, (each) =>
            each.payable.id === payable.entityId ? [{ ...each, payable }] : [],
          ),
        ),
      );

      return [
        ...Array.flatMap(some, ({ payable, document, of }) =>
          settledOf(payable, document, payable.kind === of ? 1 : -1, known),
        ),
        ...rest,
      ];
    });

  const billIds = Array.dedupe(yield* billsOf(paid));
  const own = yield* everyOf(billIds, (entityId) =>
    findPayables({ eq: { entityKind: Bill.ENTITY }, in: { entityId } }),
  );

  return {
    billIds: Array.map(billIds, (id) => Bill.BillId.make(id)),
    settlements: yield* settling(
      Array.map(own, (payable) => ({
        payable,
        document: referTo(Bill.ENTITY, payable.entityId),
        of: payable.kind,
      })),
    ),
  };
});
