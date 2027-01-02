/** Unit: what the subscribers do with each state of an order and its invoice, with stand-ins for both services. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as DimensionSet from "../../src/DimensionSet.ts";
import type * as DomainEvent from "../../src/DomainEvent.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as CreditNoteEvent from "../../src/invoicing/CreditNoteEvent.ts";
import * as CreditNotes from "../../src/invoicing/CreditNotes.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as InvoiceEvent from "../../src/invoicing/InvoiceEvent.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import * as SalesLink from "../../src/invoicing/SalesLink.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Invoicing from "../../src/sales/Invoicing.ts";
import type * as Line from "../../src/sales/Line.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesOrderEvent from "../../src/sales/SalesOrderEvent.ts";
import * as SalesOrders from "../../src/sales/SalesOrders.ts";
import * as SalesReturn from "../../src/sales/SalesReturn.ts";
import * as SalesReturnEvent from "../../src/sales/SalesReturnEvent.ts";
import * as SalesReturns from "../../src/sales/SalesReturns.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { AUD, day, decimal, money, quantity, show } from "../catalogue/fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

/** What there is, and what was asked of either service. */
class Kept extends Context.Service<
  Kept,
  {
    readonly order: Ref.Ref<Option.Option<SalesOrder.SalesOrder>>;
    readonly invoice: Ref.Ref<Option.Option<Invoice.Invoice>>;
    readonly returned: Ref.Ref<Option.Option<SalesReturn.SalesReturn>>;
    readonly note: Ref.Ref<Option.Option<CreditNote.CreditNote>>;
    readonly asked: Ref.Ref<ReadonlyArray<unknown>>;
  }
>()("test/invoicing/Kept") {}

const kept = Layer.effect(
  Kept,
  Effect.all(
    {
      order: Ref.make(Option.none<SalesOrder.SalesOrder>()),
      invoice: Ref.make(Option.none<Invoice.Invoice>()),
      returned: Ref.make(Option.none<SalesReturn.SalesReturn>()),
      note: Ref.make(Option.none<CreditNote.CreditNote>()),
      asked: Ref.make<ReadonlyArray<unknown>>([]),
    },
    { concurrency: 1 },
  ),
);

const standIns = Layer.unwrap(
  Effect.map(Kept, ({ order, invoice, returned, note, asked }) => {
    const the = <A>(ref: Ref.Ref<Option.Option<A>>) =>
      Effect.flatMap(Ref.get(ref), (found) => Effect.orDie(Effect.fromOption(found)));
    const all = <A>(ref: Ref.Ref<Option.Option<A>>) =>
      Effect.map(Ref.get(ref), (found) => ({
        items: Option.toArray(found),
        nextCursor: Option.none(),
      }));
    const currentOrder = the(order);
    const currentInvoice = the(invoice);
    const answer = <A>(what: ReadonlyArray<unknown>, next: Effect.Effect<A>) =>
      Effect.andThen(Ref.update(asked, Array.append(what)), next);

    return Layer.mergeAll(
      Layer.mock(SalesOrders.SalesOrders)({ get: () => currentOrder }),
      Layer.mock(Invoicing.Invoicing)({
        recordInvoiced: (_, requestId, number) =>
          answer(["invoiced", requestId, number], currentOrder),
        withdraw: (_, requestId) => answer(["withdraw", requestId], currentOrder),
        recordCredited: (_, { reference, charges }) =>
          answer(
            [
              "credited",
              reference,
              ...Array.map(charges, (charge) => [
                BigDecimal.format(charge.quantity),
                show(charge.amount),
              ]),
            ],
            currentOrder,
          ),
      }),
      Layer.mock(Invoices.Invoices)({
        get: () => currentInvoice,
        find: () => all(invoice),
        create: (input) => answer(["create", input], sampleOf(Invoice.Invoice)),
        issue: (id) => answer(["issue", id], currentInvoice),
        archive: (id) => answer(["archive", id], currentInvoice),
      }),
      Layer.mock(SalesReturns.SalesReturns)({
        get: () => the(returned),
        find: () => all(returned),
      }),
      Layer.mock(CreditNotes.CreditNotes)({
        get: () => the(note),
        find: () => all(note),
        create: (input) => answer(["credit", input], sampleOf(CreditNote.CreditNote)),
        issue: (id) => answer(["issue", id], the(note)),
      }),
    );
  }),
);

const services = standIns.pipe(
  Layer.provideMerge(kept),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

const requestId = SalesOrder.InvoiceRequestId.make("0190a6e4-1c2d-7abc-8def-000000000031");

const dimensions = {
  project: DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
};

/** An order that asked for two of its three chairs, and what it says came of that. */
const orderWith = Effect.fnUntraced(function* (
  status: SalesOrder.InvoiceRequest["status"],
  credits: ReadonlyArray<{
    readonly reference: string;
    readonly quantity: string;
    readonly amount: string;
  }> = [],
) {
  const sample = yield* sampleOf(SalesOrder.SalesOrder);
  const line = new SalesOrder.OrderLine({
    ...fieldsOf(yield* sampleOf(SalesOrder.OrderLine)),
    description: "Chair",
    quantity: quantity("3"),
    unitPrice: money("50"),
    dimensions,
  });
  const stamp: Audit.Stamp = { at: sample.audit.createdAt, by: "ana" };
  const order = new SalesOrder.SalesOrder({
    ...fieldsOf(sample),
    lines: [line],
    invoiceRequests: [
      {
        id: requestId,
        status,
        requested: stamp,
        reference: Option.none(),
        charges: [{ lineId: line.id, quantity: decimal("2"), amount: money("100") }],
      },
    ],
    credits: Array.map(credits, ({ reference, quantity: count, amount }) => ({
      reference,
      at: stamp.at,
      charges: [{ lineId: line.id, quantity: decimal(count), amount: money(amount) }],
    })),
  });
  yield* Effect.flatMap(Kept, (state) => Ref.set(state.order, Option.some(order)));

  return order;
});

/** The invoice that is there, for the order's request unless told otherwise. */
const invoiceWith = Effect.fnUntraced(function* (
  order: SalesOrder.SalesOrder,
  {
    status,
    isArchived = false,
    key = `sales.order/${order.id}/${requestId}`,
  }: {
    readonly status: Invoice.Invoice["status"];
    readonly isArchived?: boolean;
    readonly key?: string;
  },
) {
  const sample = yield* sampleOf(Invoice.Invoice);
  const invoice = new Invoice.Invoice({
    ...fieldsOf(sample),
    status,
    number:
      status === "draft" ? Option.none() : Option.some(NumberSequence.DocumentNumber.make("INV-1")),
    requestKey: Option.some(Document.RequestKey.make(key)),
    audit: new Audit.AuditFields({
      ...fieldsOf(sample.audit),
      archivedAt: isArchived ? Option.some(sample.audit.createdAt) : Option.none(),
    }),
  });
  yield* Effect.flatMap(Kept, (state) => Ref.set(state.invoice, Option.some(invoice)));

  return invoice;
});

/** Has a subscriber handle an event, and says what it asked for. */
const heard = Effect.fnUntraced(function* <E, R>(
  make: Effect.Effect<Subscriber.Subscriber, E, R>,
  event: DomainEvent.Pending,
) {
  const { asked } = yield* Kept;
  const subscriber = yield* make;
  const envelope = yield* UnitOfWork.transaction(EventRecorder.record(event));
  yield* subscriber.handle(envelope);

  return yield* Ref.getAndSet(asked, []);
});

const aggregate = (kind: string, id: string) => ({ kind, id, version: 1 });

const requested = (order: SalesOrder.SalesOrder) =>
  SalesOrderEvent.InvoiceRequested.of({
    aggregate: aggregate(SalesOrder.ENTITY, order.id),
    payload: { ...SalesOrderEvent.chargedOf(order, []), requestId },
  });

const withdrawn = (order: SalesOrder.SalesOrder) =>
  SalesOrderEvent.InvoiceWithdrawn.of({
    aggregate: aggregate(SalesOrder.ENTITY, order.id),
    payload: { ...SalesOrderEvent.chargedOf(order, []), requestId },
  });

const created = (invoice: Invoice.Invoice) =>
  InvoiceEvent.Created.of({
    aggregate: aggregate(Invoice.ENTITY, invoice.id),
    payload: InvoiceEvent.payloadOf(invoice),
  });

const voided = (invoice: Invoice.Invoice) =>
  InvoiceEvent.Voided.of({
    aggregate: aggregate(Invoice.ENTITY, invoice.id),
    payload: { ...InvoiceEvent.payloadOf(invoice), on: day("2026-07-01") },
  });

layer(services, { buildPerTest: true })("invoices for what sales asks for", (it) => {
  it.effect("are drafted while they are wanted, and once", () =>
    inCompany(
      Effect.gen(function* () {
        const order = yield* orderWith("requested");
        expect(yield* heard(SalesLink.raiseInvoices, requested(order))).toMatchObject([
          [
            "create",
            {
              customerId: order.billTo.partyId,
              requestKey: `sales.order/${order.id}/${requestId}`,
              lines: [{ description: "Chair", amount: money("100"), dimensions }],
            },
          ],
        ]);

        yield* invoiceWith(order, { status: "draft" });
        expect(yield* heard(SalesLink.raiseInvoices, requested(order))).toEqual([]);
      }),
    ),
  );

  it.effect("are given up with their request, unless they were issued", () =>
    inCompany(
      Effect.gen(function* () {
        const order = yield* orderWith("withdrawn");
        expect(yield* heard(SalesLink.raiseInvoices, requested(order))).toEqual([]);
        expect(yield* heard(SalesLink.raiseInvoices, withdrawn(order))).toEqual([]);

        const draft = yield* invoiceWith(order, { status: "draft" });
        expect(yield* heard(SalesLink.issueInvoices, created(draft))).toEqual([]);
        expect(yield* heard(SalesLink.raiseInvoices, withdrawn(order))).toEqual([
          ["archive", draft.id],
        ]);

        yield* invoiceWith(order, { status: "issued" });
        expect(yield* heard(SalesLink.raiseInvoices, withdrawn(order))).toEqual([]);
      }),
    ),
  );

  it.effect("are issued when sales asked for them, and nobody else's are", () =>
    inCompany(
      Effect.gen(function* () {
        const order = yield* orderWith("requested");
        const draft = yield* invoiceWith(order, { status: "draft" });
        expect(yield* heard(SalesLink.issueInvoices, created(draft))).toEqual([
          ["issue", draft.id],
        ]);

        const other = yield* invoiceWith(order, { status: "draft", key: "contract/7/2026-07" });
        expect(yield* heard(SalesLink.issueInvoices, created(other))).toEqual([]);
        expect(yield* heard(SalesLink.reportInvoices, voided(other))).toEqual([]);
      }),
    ),
  );

  it.effect("are reported as they are now, whatever the event said", () =>
    inCompany(
      Effect.gen(function* () {
        const order = yield* orderWith("requested");
        const draft = yield* invoiceWith(order, { status: "draft" });
        expect(yield* heard(SalesLink.reportInvoices, voided(draft))).toEqual([]);

        const archived = yield* invoiceWith(order, { status: "draft", isArchived: true });
        expect(yield* heard(SalesLink.reportInvoices, voided(archived))).toEqual([
          ["withdraw", requestId],
        ]);

        const issued = yield* invoiceWith(order, { status: "issued" });
        expect(yield* heard(SalesLink.reportInvoices, voided(issued))).toEqual([
          ["invoiced", requestId, "INV-1"],
        ]);

        // It was voided before the order heard that it was issued.
        const gone = yield* invoiceWith(order, { status: "voided" });
        expect(yield* heard(SalesLink.reportInvoices, voided(gone))).toEqual([
          ["withdraw", requestId],
        ]);
      }),
    ),
  );

  it.effect("are credited once they are voided, for what is left of them", () =>
    inCompany(
      Effect.gen(function* () {
        const order = yield* orderWith("invoiced", [
          { reference: "RMA-1", quantity: "1", amount: "50" },
        ]);
        const invoice = yield* invoiceWith(order, { status: "voided" });
        expect(yield* heard(SalesLink.reportInvoices, voided(invoice))).toEqual([
          ["credited", invoice.id, ["1", "50 AUD"]],
        ]);

        yield* orderWith("invoiced", [{ reference: "RMA-1", quantity: "2", amount: "100" }]);
        expect(yield* heard(SalesLink.reportInvoices, voided(invoice))).toEqual([]);

        // The order heard of it already, and something else of the line was invoiced since.
        yield* orderWith("invoiced", [{ reference: invoice.id, quantity: "1", amount: "50" }]);
        expect(yield* heard(SalesLink.reportInvoices, voided(invoice))).toEqual([]);
      }),
    ),
  );
});

/** A return of two chairs that were thrown away, for 100 dollars. */
const returnOf = Effect.fnUntraced(function* (order: SalesOrder.SalesOrder) {
  const lineId = yield* Effect.map(Effect.fromOption(Array.head(order.lines)), ({ id }) => id);
  const returned = new SalesReturn.SalesReturn({
    ...fieldsOf(yield* sampleOf(SalesReturn.SalesReturn)),
    orderId: order.id,
    status: "completed",
    lines: [
      {
        ...(yield* sampleOf(SalesReturn.ReturnLine)),
        lineId,
        received: decimal("2"),
        disposition: "scrap",
      },
    ],
    credit: Option.some({
      charges: [{ lineId, quantity: decimal("2"), amount: money("100") }],
      fee: money("0"),
      total: money("100"),
    }),
  });
  yield* Effect.flatMap(Kept, (state) => Ref.set(state.returned, Option.some(returned)));

  return { returned, lineId };
});

/** The invoice that is there, which bills two chairs of an order as it was issued. */
const billing = Effect.fnUntraced(function* (order: SalesOrder.SalesOrder, lineId: Line.LineId) {
  const invoice = yield* invoiceWith(order, { status: "issued" });
  const line = new Document.Line({
    ...fieldsOf(yield* sampleOf(Document.Line)),
    quantity: Option.some(quantity("2")),
    amount: money("100"),
    source: Option.some({
      document: { entityKind: SalesOrder.ENTITY, entityId: order.id },
      lineId,
    }),
  });
  const billed = new Invoice.Invoice({ ...fieldsOf(invoice), lines: [line] });
  yield* Effect.flatMap(Kept, (state) => Ref.set(state.invoice, Option.some(billed)));

  return { billed, line };
});

const creditAsked = ({ id, number, orderId, companyId, customerId }: SalesReturn.SalesReturn) =>
  SalesReturnEvent.CreditRequested.of({
    aggregate: aggregate(SalesReturn.ENTITY, id),
    payload: {
      returnId: id,
      number,
      orderId,
      companyId,
      customerId,
      currency: AUD,
      isTaxInclusive: false,
      lines: [],
      fee: money("0"),
      total: money("100"),
    },
  });

const issuedNow = (invoice: Invoice.Invoice) =>
  InvoiceEvent.Issued.of({
    aggregate: aggregate(Invoice.ENTITY, invoice.id),
    payload: {
      ...InvoiceEvent.payloadOf(invoice),
      number: NumberSequence.DocumentNumber.make("INV-1"),
      date: invoice.date,
      dueOn: invoice.date,
      total: money("100"),
      tax: money("0"),
      baseTotal: money("100"),
    },
  });

layer(services, { buildPerTest: true })("credit notes for returns", (it) => {
  it.effect("are drafted from the invoice, when either is heard of last", () =>
    inCompany(
      Effect.gen(function* () {
        const order = yield* orderWith("requested");
        const { returned, lineId } = yield* returnOf(order);
        // The order still waits for its invoice.
        expect(yield* heard(SalesLink.creditReturns, creditAsked(returned))).toEqual([]);

        const { billed, line } = yield* billing(order, lineId);
        const credit = [
          "credit",
          {
            invoiceId: billed.id,
            requestKey: `sales.return/${returned.id}/${billed.id}`,
            lines: [{ lineId: line.id, quantity: quantity("2"), amount: money("100") }],
          },
        ];
        expect(yield* heard(SalesLink.creditReturns, issuedNow(billed))).toEqual([credit]);
        expect(yield* heard(SalesLink.creditReturns, creditAsked(returned))).toEqual([credit]);
      }),
    ),
  );

  it.effect("fail where there is no invoice, and none is to come", () =>
    inCompany(
      Effect.gen(function* () {
        const { returned } = yield* returnOf(yield* orderWith("invoiced"));
        const failed = heard(SalesLink.creditReturns, creditAsked(returned));
        expect(yield* Effect.flip(failed)).toMatchObject({ tag: "BusinessRuleViolation" });
      }),
    ),
  );

  it.effect("are issued when they are drafts for a return, and nobody else's are", () =>
    inCompany(
      Effect.gen(function* () {
        const { note } = yield* Kept;
        const sample = yield* sampleOf(CreditNote.CreditNote);
        const issuing = Effect.fnUntraced(function* (
          status: Invoice.Status,
          requestKey: Option.Option<string>,
        ) {
          const draft = new CreditNote.CreditNote({
            ...fieldsOf(sample),
            status,
            requestKey: Option.map(requestKey, (key) => Document.RequestKey.make(key)),
            audit: new Audit.AuditFields({
              ...fieldsOf(sample.audit),
              archivedAt: Option.none(),
            }),
          });
          yield* Ref.set(note, Option.some(draft));
          return yield* heard(
            SalesLink.issueCreditNotes,
            CreditNoteEvent.Created.of({
              aggregate: aggregate(CreditNote.ENTITY, draft.id),
              payload: CreditNoteEvent.payloadOf(draft),
            }),
          );
        });
        const key = Option.some("sales.return/1/2");
        expect(yield* issuing("draft", key)).toEqual([["issue", sample.id]]);
        expect(yield* issuing("issued", key)).toEqual([]);
        expect(yield* issuing("draft", Option.none())).toEqual([]);
      }),
    ),
  );
});
