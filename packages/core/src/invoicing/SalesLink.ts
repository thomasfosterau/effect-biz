/**
 * Invoices for what sales asks to have invoiced, over the services of both
 * modules, whoever provides them. It is in a file of its own so that a host
 * without sales need not load it. Sales knows nothing of invoicing.
 *
 * | Subscriber | What it does |
 * | --- | --- |
 * | {@link raiseInvoices} | drafts an invoice for each request, and archives the draft of one that is withdrawn |
 * | {@link issueInvoices} | issues those drafts, for a host where nobody looks at them first |
 * | {@link reportInvoices} | tells the order what came of each |
 * | {@link creditReturns} | drafts credit notes for what came back of an order |
 * | {@link issueCreditNotes} | issues those drafts, for a host where nobody looks at them first |
 *
 * They act as the system principal {@link NAME}, which the host's policies let
 * do `sales-order:read`, `sales-invoicing:record`, `sales-invoicing:request`,
 * `party:read` and, of invoices, `create`, `raise`, `read`, `list`, `issue`
 * and `archive`. What credits returns needs `sales-return:read`,
 * `sales-return:list` and, of credit notes, `create`, `raise`, `read`, `list`
 * and `issue`.
 *
 * See {@link raiseInvoices} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import { everyPage } from "../internal/service.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as Invoicing from "../sales/Invoicing.js";
import { Invoices as Invoiced } from "../sales/ProviderInternal.js";
import * as SalesOrder from "../sales/SalesOrder.js";
import * as SalesOrderEvent from "../sales/SalesOrderEvent.js";
import * as SalesOrders from "../sales/SalesOrders.js";
import * as SalesReturn from "../sales/SalesReturn.js";
import * as SalesReturnEvent from "../sales/SalesReturnEvent.js";
import * as SalesReturns from "../sales/SalesReturns.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as CreditNote from "./CreditNote.js";
import * as CreditNoteEvent from "./CreditNoteEvent.js";
import * as CreditNotes from "./CreditNotes.js";
import * as Document from "./Document.js";
import * as ReturnCredits from "./internal/returnCredits.js";
import { violation } from "./internal/rules.js";
import * as Invoice from "./Invoice.js";
import * as InvoiceEvent from "./InvoiceEvent.js";
import * as Invoices from "./Invoices.js";

/** The name of the system principal that reads and answers sales. */
export const NAME = "invoicing.sales";

/** The sales orders that an invoice bills something of, as its lines' `source` says. */
export const ordersOf = ({
  lines,
}: Pick<Invoice.Invoice, "lines">): ReadonlyArray<SalesOrder.SalesOrderId> =>
  Array.dedupeWith(
    Array.flatMap(lines, ({ source }) =>
      Array.flatMap(Option.toArray(source), ({ document }) =>
        document.entityKind === SalesOrder.ENTITY
          ? Option.toArray(Schema.decodeOption(SalesOrder.SalesOrderId)(document.entityId))
          : [],
      ),
    ),
    Equivalence.strictEqual(),
  );

/** A request of an order's for an invoice. */
interface Request {
  readonly orderId: SalesOrder.SalesOrderId;
  readonly requestId: SalesOrder.InvoiceRequestId;
}

const PREFIX = "sales.order";

const keyOf = ({ orderId, requestId }: Request) =>
  Document.RequestKey.make(`${PREFIX}/${orderId}/${requestId}`);

const Parts = Schema.Tuple([
  Schema.Literal(PREFIX),
  SalesOrder.SalesOrderId,
  SalesOrder.InvoiceRequestId,
]);

/** The request that an invoice was raised for, if sales asked for it. */
const requestOf = ({ requestKey }: Pick<Invoice.Invoice, "requestKey">): Option.Option<Request> =>
  Option.map(
    Option.flatMap(requestKey, (key) => Schema.decodeUnknownOption(Parts)(key.split("/"))),
    ([, orderId, requestId]) => ({ orderId, requestId }),
  );

/** An order's request as it is now, if it has it. */
const asked = (order: SalesOrder.SalesOrder, requestId: SalesOrder.InvoiceRequestId) =>
  Array.findFirst(order.invoiceRequests, ({ id }) => id === requestId);

/** The invoice that was raised for a request, archived or not. */
const raisedFor = (request: Request) =>
  Effect.map(
    Invoices.Invoices.use(({ find }) =>
      find({ requestKeys: [keyOf(request)], archived: "include" }),
    ),
    ({ items }) => Array.head(items),
  );

/** What to bill for a request: what was asked for of each line, in the order's words. */
const linesOf = (
  order: SalesOrder.SalesOrder,
  { charges }: SalesOrder.InvoiceRequest,
): ReadonlyArray<Document.LineInput> =>
  Array.flatMap(charges, ({ lineId, quantity, amount }) =>
    Array.map(
      Array.filter(order.lines, ({ id }) => id === lineId),
      ({ variantId, description, quantity: { unit }, unitPrice, taxCategory, dimensions }) => ({
        ...(Option.isSome(variantId) && { variantId: variantId.value }),
        description,
        // A milestone is a share of the price, and bills no quantity.
        ...(BigDecimal.isPositive(quantity) && {
          quantity: new Quantity.Quantity({ amount: quantity, unit }),
          unitPrice,
        }),
        amount,
        ...(Option.isSome(taxCategory) && { taxCategory: taxCategory.value }),
        dimensions,
        source: { document: { entityKind: SalesOrder.ENTITY, entityId: order.id }, lineId },
      }),
    ),
  );

/** Drafts the invoice that was asked for, unless it is there or nobody wants it any more. */
const raise = Effect.fnUntraced(function* (request: Request) {
  const order = yield* SalesOrders.SalesOrders.use(({ get }) => get(request.orderId));
  const wanted = Option.filter(
    asked(order, request.requestId),
    ({ status }) => status === "requested",
  );
  if (Option.isNone(wanted) || Option.isSome(yield* raisedFor(request))) return;
  const { billTo, currency, isTaxInclusive, paymentTerms, customerReference } = order;
  const invoices = yield* Invoices.Invoices;
  yield* invoices
    .create({
      customerId: billTo.partyId,
      currency,
      isTaxInclusive,
      ...(Option.isSome(paymentTerms) && { paymentTerms: paymentTerms.value }),
      ...(Option.isSome(customerReference) && { customerReference: customerReference.value }),
      requestKey: keyOf(request),
      lines: linesOf(order, wanted.value),
    })
    .pipe(Tenancy.withCompany(order.companyId));
});

const isDraft = (invoice: Invoice.Invoice) =>
  invoice.status === "draft" && !Audit.isArchived(invoice);

/** Archives the draft for a request that was withdrawn. */
const giveUp = Effect.fnUntraced(function* (request: Request) {
  const draft = Option.filter(yield* raisedFor(request), isDraft);
  if (Option.isNone(draft)) return;
  const { id, companyId, audit } = draft.value;
  yield* Invoices.Invoices.use(({ archive }) => archive(id, audit.version)).pipe(
    Tenancy.withCompany(companyId),
  );
});

/**
 * Drafts an invoice for what an order asks to have invoiced, to whoever pays
 * for it, on the order's payment terms and with its customer's reference. Each
 * line names the order's line as its `source`.
 *
 * A request has one invoice, however often it is delivered. One that is
 * withdrawn before its invoice is issued has its draft archived.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as SalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
 *
 * // Give them to the host's `Dispatcher` with the others. Leave `issueInvoices`
 * // out to have staff look at each draft, and issue it.
 * export const subscribers = Effect.all([
 *   SalesLink.raiseInvoices,
 *   SalesLink.issueInvoices,
 *   SalesLink.reportInvoices,
 * ]);
 *
 * console.log(Effect.isEffect(subscribers), SalesLink.NAME); // true "invoicing.sales"
 * ```
 */
export const raiseInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Invoices.Invoices | SalesOrders.SalesOrders>
> = Subscriber.make(
  "invoicing.raise-invoices",
  // In one subscriber, so that a request is never heard of after its withdrawal.
  [SalesOrderEvent.InvoiceRequested, SalesOrderEvent.InvoiceWithdrawn],
  ({ type, payload }) =>
    (type === SalesOrderEvent.InvoiceRequested.type ? raise(payload) : giveUp(payload)).pipe(
      Auth.System.provide(NAME),
    ),
);

/**
 * Issues the invoices that {@link raiseInvoices} drafts, on the day it does.
 * One that can't be issued, as when a line has no tax code, stays a draft:
 * issue it once that is put right, or have the outbox deliver the event again.
 */
export const issueInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Invoices.Invoices | SalesOrders.SalesOrders>
> = Subscriber.make(
  "invoicing.issue-invoices",
  [InvoiceEvent.Created],
  Effect.fnUntraced(function* ({ payload: { invoiceId } }) {
    const invoices = yield* Invoices.Invoices;
    const invoice = yield* invoices.get(invoiceId);
    const request = Option.filter(requestOf(invoice), () => isDraft(invoice));
    if (Option.isNone(request)) return;
    const { orderId, requestId } = request.value;
    const order = yield* SalesOrders.SalesOrders.use(({ get }) => get(orderId));
    const isWanted = Option.exists(asked(order, requestId), ({ status }) => status === "requested");
    // One that was withdrawn has its draft archived instead.
    if (!isWanted) return;
    yield* invoices
      .issue(invoiceId, {}, invoice.audit.version)
      .pipe(Tenancy.withCompany(invoice.companyId));
  }, Auth.System.provide(NAME)),
);

/** What of a request's charges is still invoiced, which a return may have taken some off. */
const leftOf = (
  order: SalesOrder.SalesOrder,
  { charges }: SalesOrder.InvoiceRequest,
): ReadonlyArray<SalesOrder.Charge> =>
  Array.filter(
    Array.map(charges, ({ lineId, quantity, amount }) => {
      const invoiced = Invoiced.committedOf(order, lineId);
      return {
        lineId,
        quantity: BigDecimal.min(quantity, invoiced.quantity),
        amount: Money.make(BigDecimal.min(amount.amount, invoiced.amount), amount.currency),
      };
    }),
    ({ quantity, amount }) => Invoiced.isSome({ quantity, amount: amount.amount }),
  );

/**
 * Tells an order what came of each invoice that it asked for:
 *
 * - its number, once it is issued;
 * - that there is none, when its draft is archived: the order may ask again;
 * - that it was taken back, when it is voided: a credit by the invoice's id,
 *   after which the same may be invoiced again.
 */
export const reportInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Invoices.Invoices | SalesOrders.SalesOrders | Invoicing.Invoicing>
> = Subscriber.make(
  "invoicing.report-invoices",
  [InvoiceEvent.Issued, InvoiceEvent.Voided, InvoiceEvent.Archived],
  Effect.fnUntraced(function* ({ payload: { invoiceId } }) {
    const invoice = yield* Invoices.Invoices.use(({ get }) => get(invoiceId));
    const request = requestOf(invoice);
    if (Option.isNone(request)) return;
    const { orderId, requestId } = request.value;
    const sales = yield* Invoicing.Invoicing;
    /** Takes back an invoice that the order was told of, or says that there will be none. */
    const retract = Effect.gen(function* () {
      const order = yield* SalesOrders.SalesOrders.use(({ get }) => get(orderId));
      const answered = Option.filter(
        asked(order, requestId),
        ({ status }) => status === "invoiced",
      );
      if (Option.isNone(answered)) return yield* sales.withdraw(orderId, requestId);
      const isTold = Array.some(order.credits, ({ reference }) => reference === invoiceId);
      const charges = isTold ? [] : leftOf(order, answered.value);

      return Array.isReadonlyArrayNonEmpty(charges)
        ? yield* sales.recordCredited(
            orderId,
            { reference: invoiceId, charges },
            order.audit.version,
          )
        : order;
    });
    // As it is now, and not as it was: one may be voided before the order hears that it was issued.
    yield* Match.value(invoice.status).pipe(
      Match.when("draft", () =>
        Audit.isArchived(invoice) ? sales.withdraw(orderId, requestId) : Effect.void,
      ),
      Match.when("issued", () =>
        Effect.flatMap(Effect.orDie(Effect.fromOption(invoice.number)), (number) =>
          sales.recordInvoiced(orderId, requestId, number),
        ),
      ),
      Match.when("voided", () => retract),
      Match.exhaustive,
      Tenancy.withCompany(invoice.companyId),
    );
  }, Auth.System.provide(NAME)),
);

const RETURN = "sales.return";

/** The start of the key of each credit note for a return, which ends with the invoice it is for. */
const creditKeyOf = (returnId: SalesReturn.SalesReturnId) => `${RETURN}/${returnId}/`;

const isForReturn = ({ requestKey }: Pick<CreditNote.CreditNote, "requestKey">) =>
  Option.exists(requestKey, (key) => key.startsWith(`${RETURN}/`));

const byDate = Order.mapInput(Order.String, ({ date }: Invoice.Invoice) => date);

/** Drafts the credit notes that returns of an order are still to have, and says whether that is all of it. */
const creditFor = Effect.fnUntraced(function* (
  orderId: SalesOrder.SalesOrderId,
  returned: ReadonlyArray<SalesReturn.SalesReturn>,
) {
  const creditNotes = yield* CreditNotes.CreditNotes;
  const invoices = yield* Invoices.Invoices.use(({ find }) =>
    everyPage((page) => find({ sourceIds: [orderId], eq: { status: "issued" } }, page)),
  );
  const kept = yield* everyPage((page) =>
    creditNotes.find({ sourceIds: [orderId], archived: "include" }, page),
  );
  return yield* Effect.reduce(
    returned,
    () => ({ notes: kept, isAll: true }),
    Effect.fnUntraced(function* (so, each) {
      const prefix = creditKeyOf(each.id);
      const own = Array.filter(so.notes, ({ requestKey }) =>
        Option.exists(requestKey, (key) => key.startsWith(prefix)),
      );
      const wanted = yield* Effect.fromResult(ReturnCredits.wantedOf(each));
      const { notes, left } = yield* Effect.reduce(
        // An invoice has one credit note for a return, whatever became of it.
        Array.filter(
          Array.sort(invoices, byDate),
          ({ id }) => !Array.some(own, ({ invoiceId }) => invoiceId === id),
        ),
        () => ({ notes: so.notes, left: ReturnCredits.beyond(orderId, wanted, own) }),
        Effect.fnUntraced(function* (found, invoice) {
          const { lines, left: rest } = ReturnCredits.takeFrom(
            orderId,
            invoice,
            found.notes,
            found.left,
          );
          if (Array.isReadonlyArrayEmpty(lines)) return found;
          const note = yield* creditNotes.create({
            invoiceId: invoice.id,
            lines,
            requestKey: Document.RequestKey.make(`${prefix}${invoice.id}`),
          });

          return { notes: [...found.notes, note], left: rest };
        }),
      );

      return { notes, isAll: so.isAll && !ReturnCredits.isLeft(left) };
    }),
  );
});

/** Credits a return that was completed. */
const creditReturn = Effect.fnUntraced(function* (returnId: SalesReturn.SalesReturnId) {
  const each = yield* SalesReturns.SalesReturns.use(({ get }) => get(returnId));
  const { isAll } = yield* creditFor(each.orderId, [each]).pipe(
    Tenancy.withCompany(each.companyId),
  );
  const { invoiceRequests } = yield* SalesOrders.SalesOrders.use(({ get }) => get(each.orderId));
  const isAwaited = Array.some(invoiceRequests, ({ status }) => status === "requested");

  return yield* isAll || isAwaited
    ? Effect.void
    : Effect.fail(
        violation("no-invoice-to-credit", "The order's invoices have too little left to credit", {
          returnId,
        }),
      );
});

/** Credits what came back of an invoice's orders before it was issued. */
const creditEarlier = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
  const { lines, companyId } = yield* Invoices.Invoices.use(({ get }) => get(invoiceId));
  const orderIds = ordersOf({ lines });
  const returns = yield* SalesReturns.SalesReturns;
  yield* Effect.forEach(
    orderIds,
    Effect.fnUntraced(function* (orderId) {
      const completed = yield* everyPage((page) =>
        returns.find({ eq: { orderId, status: "completed" } }, page),
      );
      if (Array.isReadonlyArrayNonEmpty(completed)) yield* creditFor(orderId, completed);
    }),
    { concurrency: 1, discard: true },
  ).pipe(Tenancy.withCompany(companyId));
});

/**
 * Drafts credit notes for what sales asks to have credited of a return, less
 * the fee that it keeps: one for each of the order's invoices that billed what
 * came back, the oldest first, and never for more than is left of it.
 *
 * What came back before its invoice was issued is credited once it is. When
 * the order waits for no invoice and its own don't cover the return, as when
 * staff billed it elsewhere, the event fails
 * (`invoicing.no-invoice-to-credit`) and stays with the outbox's failures.
 */
export const creditReturns: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | CreditNotes.CreditNotes
    | Invoices.Invoices
    | SalesOrders.SalesOrders
    | SalesReturns.SalesReturns
  >
> = Subscriber.make(
  "invoicing.credit-returns",
  [SalesReturnEvent.CreditRequested, InvoiceEvent.Issued],
  ({ type, payload }) =>
    (type === SalesReturnEvent.CreditRequested.type
      ? creditReturn(payload.returnId)
      : creditEarlier(payload.invoiceId)
    ).pipe(Auth.System.provide(NAME)),
);

/** Issues the credit notes that {@link creditReturns} drafts, on the day it does. */
export const issueCreditNotes: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<CreditNotes.CreditNotes>
> = Subscriber.make(
  "invoicing.issue-credit-notes",
  [CreditNoteEvent.Created],
  Effect.fnUntraced(function* ({ payload: { creditNoteId } }) {
    const creditNotes = yield* CreditNotes.CreditNotes;
    const note = yield* creditNotes.get(creditNoteId);
    if (!isForReturn(note) || note.status !== "draft" || Audit.isArchived(note)) return;
    yield* creditNotes
      .issue(creditNoteId, {}, note.audit.version)
      .pipe(Tenancy.withCompany(note.companyId));
  }, Auth.System.provide(NAME)),
);
