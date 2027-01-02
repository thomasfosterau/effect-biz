/**
 * Tells sales orders how much of them was paid, over the services of sales,
 * invoicing and receivables, whoever provides them. It is in a file of its own
 * so that a host without sales need not load it. Sales knows nothing of
 * receivables.
 *
 * {@link reportPayments} acts as the system principal {@link NAME}, which the
 * host's policies let do `sales-order:read`, `sales-order:record-payment`,
 * `invoice:read`, `invoice:list`, `credit-note:list`, `receivable:read`,
 * `receivable:list` and `allocation:list`.
 *
 * See {@link reportPayments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import { everyPage } from "../internal/service.js";
import * as CreditNote from "../invoicing/CreditNote.js";
import * as CreditNotes from "../invoicing/CreditNotes.js";
import * as Invoice from "../invoicing/Invoice.js";
import * as InvoiceEvent from "../invoicing/InvoiceEvent.js";
import * as Invoices from "../invoicing/Invoices.js";
import { ordersOf } from "../invoicing/SalesLink.js";
import { Invoices as Invoiced } from "../sales/ProviderInternal.js";
import type * as SalesOrder from "../sales/SalesOrder.js";
import * as SalesOrderEvent from "../sales/SalesOrderEvent.js";
import * as SalesOrders from "../sales/SalesOrders.js";
import * as SalesReturnEvent from "../sales/SalesReturnEvent.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as AllocationEvent from "./AllocationEvent.js";
import * as Allocations from "./Allocations.js";
import type * as Receivable from "./Receivable.js";
import * as Receivables from "./Receivables.js";

/** The name of the system principal that reads what was paid, and tells the order. */
export const NAME = "receivables.sales";

/** Whether nothing is left of an invoice to pay: it was paid, or its credit notes took all of it off. */
const isOver = ({ paidOn, credited, total }: Invoice.Invoice) =>
  Option.isSome(paidOn) ||
  BigDecimal.isZero(total.amount) ||
  Option.exists(credited, ({ amount }) => BigDecimal.isGreaterThanOrEqualTo(amount, total.amount));

/** Whether a check holds of any of some things, in turn, and no further than the first. */
const isAny = <A, E, R>(
  items: ReadonlyArray<A>,
  check: (item: A) => Effect.Effect<boolean, E, R>,
): Effect.Effect<boolean, E, R> => Effect.map(Effect.findFirst(items, check), Option.isSome);

/** Whether anything but its own credit notes was set against an invoice. */
const isPaidInPart = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
  const receivables = yield* Receivables.Receivables;
  const allocations = yield* Allocations.Allocations;
  const notes = yield* CreditNotes.CreditNotes.use(({ find }) =>
    everyPage((page) => find({ eq: { invoiceId } }, page)),
  );
  const owed = yield* everyPage((page) =>
    receivables.find({ eq: { entityKind: Invoice.ENTITY, entityId: invoiceId } }, page),
  );
  const applied = Array.flatten(
    yield* Effect.forEach(
      owed,
      ({ id: owedId }) =>
        everyPage((page) => allocations.find({ eq: { owedId, status: "applied" } }, page)),
      { concurrency: 1 },
    ),
  );
  const isPayment = ({ entityKind, entityId }: Receivable.Receivable) =>
    entityKind !== CreditNote.ENTITY || !Array.some(notes, ({ id }) => id === entityId);

  return yield* isAny(applied, ({ creditId }) => Effect.map(receivables.get(creditId), isPayment));
});

/** How much of an order was paid, or none while nothing was billed and nothing said. */
const statusOf = Effect.fnUntraced(function* (order: SalesOrder.SalesOrder) {
  const invoices = yield* Invoices.Invoices.use(({ find }) =>
    everyPage((page) => find({ sourceIds: [order.id], eq: { status: "issued" } }, page)),
  );
  if (!Array.isReadonlyArrayNonEmpty(invoices)) {
    return Option.as(order.paymentStatus, "unpaid" as const);
  }
  const isPaid = Array.some(invoices, ({ paidOn }) => Option.isSome(paidOn));
  if (isPaid && Array.every(invoices, isOver) && Invoiced.isAllInvoiced(order)) {
    return Option.some("paid" as const);
  }
  const isPartlyPaid =
    isPaid || (yield* isAny(invoices, ({ id }: Invoice.Invoice) => isPaidInPart(id)));

  return Option.some(isPartlyPaid ? ("partially-paid" as const) : ("unpaid" as const));
});

/** Tells an order how much of it was paid as things are now, if it says otherwise. */
const tellOrder = Effect.fnUntraced(function* (orderId: SalesOrder.SalesOrderId) {
  const orders = yield* SalesOrders.SalesOrders;
  const order = yield* orders.get(orderId);
  // Neither can be told. One that is archived is told once it is restored.
  if (order.status === "draft" || Audit.isArchived(order)) return;
  yield* Effect.gen(function* () {
    const status = yield* statusOf(order);
    if (Option.isNone(status) || Option.contains(order.paymentStatus, status.value)) return;
    // By its version: of two that tell it at once, the one that read less is tried again.
    yield* orders.recordPayment(orderId, status.value, order.audit.version);
  }).pipe(Tenancy.withCompany(order.companyId));
});

const tellOrdersOf = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
  const invoice = yield* Invoices.Invoices.use(({ get }) => get(invoiceId));
  yield* Effect.forEach(ordersOf(invoice), tellOrder, { concurrency: 1, discard: true });
});

/** Tells the orders behind what an allocation settles some of, if that is an invoice. */
const tellAllocated = Effect.fnUntraced(function* (owedId: Receivable.ReceivableId) {
  const { entityKind, entityId } = yield* Receivables.Receivables.use(({ get }) => get(owedId));
  if (entityKind === Invoice.ENTITY) yield* tellOrdersOf(Invoice.InvoiceId.make(entityId));
});

/**
 * Has each sales order say how much of it was paid (`paymentStatus`), with
 * `SalesOrders.recordPayment`:
 *
 * | Status | When |
 * | --- | --- |
 * | `unpaid` | it was invoiced, and nothing was paid |
 * | `partially-paid` | some was paid, and some is owed or still to be invoiced |
 * | `paid` | all of it was invoiced, and nothing of that is owed |
 *
 * What its own credit notes take off an invoice is not owed, and was not paid.
 * An order's invoices are those with a line whose `source` it is.
 *
 * It needs to hear when an invoice was paid, which whatever keeps the payments
 * says with `Invoices.recordPaid`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as SalesLink from "@thomasfosterau/effect-biz/receivables/SalesLink";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(SalesLink.reportPayments), SalesLink.NAME); // true "receivables.sales"
 * ```
 */
export const reportPayments: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | Allocations.Allocations
    | CreditNotes.CreditNotes
    | Invoices.Invoices
    | Receivables.Receivables
    | SalesOrders.SalesOrders
  >
> = Subscriber.make(
  "receivables.report-payments",
  [
    AllocationEvent.Created,
    AllocationEvent.Undone,
    InvoiceEvent.Issued,
    InvoiceEvent.Credited,
    InvoiceEvent.Voided,
    InvoiceEvent.Paid,
    InvoiceEvent.Unpaid,
    // What is left to invoice of an order changes with these.
    SalesOrderEvent.Invoiced,
    SalesOrderEvent.InvoiceWithdrawn,
    SalesOrderEvent.Credited,
    SalesOrderEvent.Amended,
    SalesOrderEvent.Cancelled,
    SalesOrderEvent.Restored,
    SalesReturnEvent.Received,
    SalesReturnEvent.Completed,
  ],
  ({ payload }) =>
    Match.value(payload).pipe(
      Match.when({ owedId: Match.defined }, ({ owedId }) => tellAllocated(owedId)),
      Match.when({ invoiceId: Match.defined }, ({ invoiceId }) => tellOrdersOf(invoiceId)),
      Match.when({ orderId: Match.defined }, ({ orderId }) => tellOrder(orderId)),
      Match.exhaustive,
      Auth.System.provide(NAME),
    ),
);
