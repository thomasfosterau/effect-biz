/** Unit: what an order is told of each state of its invoice, with stand-ins for the services. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import type * as DomainEvent from "../../src/DomainEvent.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as CreditNotes from "../../src/invoicing/CreditNotes.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as InvoiceEvent from "../../src/invoicing/InvoiceEvent.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import * as Allocation from "../../src/receivables/Allocation.ts";
import * as AllocationEvent from "../../src/receivables/AllocationEvent.ts";
import * as Allocations from "../../src/receivables/Allocations.ts";
import * as Receivable from "../../src/receivables/Receivable.ts";
import * as Receivables from "../../src/receivables/Receivables.ts";
import * as SalesLink from "../../src/receivables/SalesLink.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesOrderEvent from "../../src/sales/SalesOrderEvent.ts";
import * as SalesOrders from "../../src/sales/SalesOrders.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { day, decimal, money, quantity } from "../catalogue/fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

interface State {
  readonly order: SalesOrder.SalesOrder;
  /** The order's invoices that are issued. */
  readonly invoices: ReadonlyArray<Invoice.Invoice>;
  readonly notes: ReadonlyArray<CreditNote.CreditNote>;
  readonly receivables: ReadonlyArray<Receivable.Receivable>;
  readonly allocations: ReadonlyArray<Allocation.Allocation>;
}

/** What there is, and what the order was told. */
class Kept extends Context.Service<
  Kept,
  {
    readonly state: Ref.Ref<Option.Option<State>>;
    readonly told: Ref.Ref<ReadonlyArray<string>>;
  }
>()("test/receivables/Kept") {}

const kept = Layer.effect(
  Kept,
  Effect.all(
    {
      state: Ref.make(Option.none<State>()),
      told: Ref.make<ReadonlyArray<string>>([]),
    },
    { concurrency: 1 },
  ),
);

const standIns = Layer.unwrap(
  Effect.map(Kept, ({ state, told }) => {
    const read = <A>(pick: (state: State) => A) =>
      Effect.map(
        Effect.flatMap(Ref.get(state), (found) => Effect.orDie(Effect.fromOption(found))),
        pick,
      );
    const all = <A>(pick: (state: State) => ReadonlyArray<A>) =>
      Effect.map(read(pick), (items) => ({ items, nextCursor: Option.none() }));
    const byId = <A extends { readonly id: string }>(
      pick: (state: State) => ReadonlyArray<A>,
      id: string,
    ) =>
      Effect.flatMap(read(pick), (items) =>
        Effect.orDie(Effect.fromOption(Array.findFirst(items, (each) => each.id === id))),
      );

    return Layer.mergeAll(
      Layer.mock(SalesOrders.SalesOrders)({
        get: () => read(({ order }) => order),
        recordPayment: (_, status) =>
          Effect.andThen(
            Ref.update(told, Array.append(status)),
            read(({ order }) => order),
          ),
      }),
      Layer.mock(Invoices.Invoices)({
        get: (id) => byId(({ invoices }) => invoices, id),
        find: () => all(({ invoices }) => invoices),
      }),
      Layer.mock(CreditNotes.CreditNotes)({ find: () => all(({ notes }) => notes) }),
      Layer.mock(Receivables.Receivables)({
        get: (id) => byId(({ receivables }) => receivables, id),
        find: () =>
          all(({ receivables }) => Array.filter(receivables, ({ kind }) => kind === "owed")),
      }),
      Layer.mock(Allocations.Allocations)({
        find: () => all(({ allocations }) => allocations),
      }),
    );
  }),
);

const services = standIns.pipe(
  Layer.provideMerge(kept),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

/** An order of one chair for 100 that was all invoiced, in one invoice, with what differs. */
const given = Effect.fnUntraced(function* ({
  order: orderChanges = {},
  invoice: invoiceChanges = {},
  settledBy = [],
}: {
  readonly order?: Partial<SalesOrder.SalesOrder>;
  readonly invoice?: Partial<Invoice.Invoice>;
  /** What is set against the invoice. */
  readonly settledBy?: ReadonlyArray<"payment" | "its credit note" | "another's credit note">;
}) {
  const sample = yield* sampleOf(SalesOrder.SalesOrder);
  const line = new SalesOrder.OrderLine({
    ...fieldsOf(yield* sampleOf(SalesOrder.OrderLine)),
    quantity: quantity("1"),
    returned: decimal("0"),
    exchanged: decimal("0"),
    total: money("100"),
  });
  const requestId = SalesOrder.InvoiceRequestId.make("0190a6e4-1c2d-7abc-8def-000000000031");
  const order = new SalesOrder.SalesOrder({
    ...fieldsOf(sample),
    status: "confirmed",
    lines: [line],
    milestones: [],
    invoiceRequests: [
      {
        id: requestId,
        status: "invoiced",
        requested: { at: sample.audit.createdAt, by: "ana" },
        reference: Option.some("INV-1"),
        charges: [{ lineId: line.id, quantity: line.quantity.amount, amount: money("100") }],
      },
    ],
    credits: [],
    paymentStatus: Option.none(),
    audit: new Audit.AuditFields({ ...fieldsOf(sample.audit), archivedAt: Option.none() }),
    ...orderChanges,
  });
  const invoice = new Invoice.Invoice({
    ...fieldsOf(yield* sampleOf(Invoice.Invoice)),
    status: "issued",
    lines: [
      new Document.Line({
        ...fieldsOf(yield* sampleOf(Document.Line)),
        source: Option.some({
          document: { entityKind: SalesOrder.ENTITY, entityId: order.id },
          lineId: line.id,
        }),
      }),
    ],
    total: money("110"),
    credited: Option.none(),
    paidOn: Option.none(),
    ...invoiceChanges,
  });
  const note = yield* sampleOf(CreditNote.CreditNote);
  const receivable = yield* sampleOf(Receivable.Receivable);
  const receivableFor = (
    digit: number,
    kind: Receivable.Kind,
    entityKind: string,
    entityId: string,
  ) =>
    new Receivable.Receivable({
      ...fieldsOf(receivable),
      id: Receivable.ReceivableId.make(`0190a6e4-1c2d-7abc-8def-0000000000b${digit}`),
      kind,
      entityKind,
      entityId,
    });
  const owed = receivableFor(0, "owed", Invoice.ENTITY, invoice.id);
  const credits = {
    payment: receivableFor(1, "credit", "CustomerPayment", order.id),
    "its credit note": receivableFor(2, "credit", CreditNote.ENTITY, note.id),
    "another's credit note": receivableFor(3, "credit", CreditNote.ENTITY, order.id),
  };
  const allocation = yield* sampleOf(Allocation.Allocation);
  const state: State = {
    order,
    invoices: [invoice],
    notes: [note],
    receivables: [owed, ...Record.values(credits)],
    allocations: Array.map(
      settledBy,
      (by) =>
        new Allocation.Allocation({
          ...fieldsOf(allocation),
          owedId: owed.id,
          creditId: credits[by].id,
        }),
    ),
  };
  yield* Effect.flatMap(Kept, (all) => Ref.set(all.state, Option.some(state)));

  return state;
});

/** Has the subscriber handle an event, and says what it told the order. */
const heard = Effect.fnUntraced(function* (event: DomainEvent.Pending) {
  const { told } = yield* Kept;
  const subscriber = yield* SalesLink.reportPayments;
  yield* subscriber.handle(yield* UnitOfWork.transaction(EventRecorder.record(event)));

  return yield* Ref.getAndSet(told, []);
});

const aboutInvoice = ({ invoices }: State) =>
  Effect.map(Effect.fromOption(Array.head(invoices)), (invoice) =>
    InvoiceEvent.Unpaid.of({
      aggregate: { kind: Invoice.ENTITY, id: invoice.id, version: 1 },
      payload: InvoiceEvent.payloadOf(invoice),
    }),
  );

const aboutOrder = ({ order }: State) =>
  SalesOrderEvent.Restored.of({
    aggregate: { kind: SalesOrder.ENTITY, id: order.id, version: 1 },
    payload: SalesOrderEvent.payloadOf(order),
  });

const paidOn = Option.some(day("2026-07-20"));

layer(services, { buildPerTest: true })("how much of an order was paid", (it) => {
  it.effect("is what its invoices and what settles them say now", () =>
    inCompany(
      Effect.gen(function* () {
        const toldOf = Effect.fnUntraced(function* (input: Parameters<typeof given>[0]) {
          return yield* heard(yield* aboutInvoice(yield* given(input)));
        });
        expect(yield* toldOf({})).toEqual(["unpaid"]);
        expect(yield* toldOf({ settledBy: ["its credit note"] })).toEqual(["unpaid"]);
        expect(yield* toldOf({ settledBy: ["its credit note", "payment"] })).toEqual([
          "partially-paid",
        ]);
        expect(yield* toldOf({ settledBy: ["another's credit note"] })).toEqual(["partially-paid"]);
        expect(yield* toldOf({ invoice: { paidOn } })).toEqual(["paid"]);
        // All of it was credited, and none paid.
        expect(yield* toldOf({ invoice: { credited: Option.some(money("110")) } })).toEqual([
          "unpaid",
        ]);
        // There is more to invoice.
        expect(yield* toldOf({ invoice: { paidOn }, order: { invoiceRequests: [] } })).toEqual([
          "partially-paid",
        ]);
      }),
    ),
  );

  it.effect("is told once, and not to an order that can't be told", () =>
    inCompany(
      Effect.gen(function* () {
        const paid = yield* given({
          invoice: { paidOn },
          order: { paymentStatus: Option.some("paid") },
        });
        expect(yield* heard(yield* aboutInvoice(paid))).toEqual([]);
        const draft = yield* given({ invoice: { paidOn }, order: { status: "draft" } });
        expect(yield* heard(aboutOrder(draft))).toEqual([]);
      }),
    ),
  );

  it.effect("goes back when every invoice is voided, and is nothing before the first", () =>
    inCompany(
      Effect.gen(function* () {
        const { state } = yield* Kept;
        const paid = yield* given({ order: { paymentStatus: Option.some("paid") } });
        yield* Ref.set(state, Option.some({ ...paid, invoices: [] }));
        expect(yield* heard(aboutOrder(paid))).toEqual(["unpaid"]);
        const fresh = yield* given({});
        yield* Ref.set(state, Option.some({ ...fresh, invoices: [] }));
        expect(yield* heard(aboutOrder(fresh))).toEqual([]);
      }),
    ),
  );

  it.effect("is heard of from an allocation to an invoice, and to nothing else", () =>
    inCompany(
      Effect.gen(function* () {
        const state = yield* given({ settledBy: ["payment"] });
        const [allocation] = state.allocations;
        const made = (owedId: Receivable.ReceivableId) =>
          Effect.map(Effect.fromOption(Option.fromUndefinedOr(allocation)), (each) =>
            AllocationEvent.Created.of({
              aggregate: { kind: Allocation.ENTITY, id: each.id, version: 1 },
              payload: { ...AllocationEvent.payloadOf(each), owedId },
            }),
          );
        const [owed, payment] = state.receivables;
        const toldBy = (each?: Receivable.Receivable) =>
          Effect.fromOption(Option.fromUndefinedOr(each)).pipe(
            Effect.flatMap(({ id }) => made(id)),
            Effect.flatMap(heard),
          );
        expect(yield* toldBy(owed)).toEqual(["partially-paid"]);
        expect(yield* toldBy(payment)).toEqual([]);
      }),
    ),
  );
});
