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
import type * as DomainEvent from "../../src/DomainEvent.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as InvoiceEvent from "../../src/invoicing/InvoiceEvent.ts";
import * as Invoices from "../../src/invoicing/Invoices.ts";
import * as SalesLink from "../../src/invoicing/SalesLink.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Invoicing from "../../src/sales/Invoicing.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesOrderEvent from "../../src/sales/SalesOrderEvent.ts";
import * as SalesOrders from "../../src/sales/SalesOrders.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { day, decimal, money, quantity, show } from "../catalogue/fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

/** What there is, and what was asked of either service. */
class Kept extends Context.Service<
  Kept,
  {
    readonly order: Ref.Ref<Option.Option<SalesOrder.SalesOrder>>;
    readonly invoice: Ref.Ref<Option.Option<Invoice.Invoice>>;
    readonly asked: Ref.Ref<ReadonlyArray<unknown>>;
  }
>()("test/invoicing/Kept") {}

const kept = Layer.effect(
  Kept,
  Effect.all(
    {
      order: Ref.make(Option.none<SalesOrder.SalesOrder>()),
      invoice: Ref.make(Option.none<Invoice.Invoice>()),
      asked: Ref.make<ReadonlyArray<unknown>>([]),
    },
    { concurrency: 1 },
  ),
);

const standIns = Layer.unwrap(
  Effect.map(Kept, ({ order, invoice, asked }) => {
    const currentOrder = Effect.flatMap(Ref.get(order), (found) =>
      Effect.orDie(Effect.fromOption(found)),
    );
    const currentInvoice = Effect.flatMap(Ref.get(invoice), (found) =>
      Effect.orDie(Effect.fromOption(found)),
    );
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
        find: () =>
          Effect.map(Ref.get(invoice), (found) => ({
            items: Option.toArray(found),
            nextCursor: Option.none(),
          })),
        create: (input) => answer(["create", input], sampleOf(Invoice.Invoice)),
        issue: (id) => answer(["issue", id], currentInvoice),
        archive: (id) => answer(["archive", id], currentInvoice),
      }),
    );
  }),
);

const services = standIns.pipe(
  Layer.provideMerge(kept),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

const requestId = SalesOrder.InvoiceRequestId.make("0190a6e4-1c2d-7abc-8def-000000000031");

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
              lines: [{ description: "Chair", amount: money("100") }],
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
