/**
 * The events recorded of purchase orders, each at version 1. A payload carries
 * ids, numbers, codes, quantities and amounts, never a name, an address or
 * what somebody wrote.
 *
 * {@link Sent}, {@link CarriedOver} and {@link Amended} tell inventory what to expect,
 * {@link ReturnRequested} what to send back, and {@link Shipped} tells sales
 * what a supplier shipped to a customer.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";

/** The payload of every event: which it is, and whose. */
const Named = Schema.Struct({
  orderId: PurchaseOrder.PurchaseOrderId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  supplierId: Party.PartyId,
});

/** What there is to come of an order. */
const Expected = Schema.Struct({
  ...Named.fields,
  deliverTo: Schema.OptionFromNullOr(Document.Destination),
  lines: Schema.Array(
    Schema.Struct({
      lineId: PurchaseOrder.LineId,
      kind: PurchaseOrder.Kind,
      variantId: Schema.OptionFromNullOr(Product.VariantId),
      /** How much is ordered, in the line's unit, what has arrived included. */
      quantity: Quantity.Quantity,
      /** How much of that arrived in the system that the order was brought in from, if any did. */
      carriedOver: Schema.optionalKey(Quantity.Quantity),
      /** What one of that unit holds, in the product's base unit. */
      contents: Schema.OptionFromNullOr(Quantity.Quantity),
      expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
      sales: Schema.OptionFromNullOr(Document.SalesLink),
    }),
  ),
});

/** Some of a line that arrived or left. */
const Moved = Schema.Struct({
  lineId: PurchaseOrder.LineId,
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** How much: in the product's base unit, or a described line's own. */
  quantity: Quantity.Quantity,
});

/** What every event says of an order. */
export const payloadOf = (order: PurchaseOrder.PurchaseOrder): typeof Named.Type => ({
  orderId: order.id,
  number: order.number,
  companyId: order.companyId,
  supplierId: order.supplierId,
});

/** What the events that tell what to expect say of an order. */
export const expectedOf = (order: PurchaseOrder.PurchaseOrder): typeof Expected.Type => ({
  ...payloadOf(order),
  deliverTo: order.deliverTo,
  lines: Array.map(
    order.lines,
    ({ id, kind, variantId, quantity, contents, expectedOn, sales }) => {
      const { received } = PurchaseOrder.carriedOverOf(order, id);
      return {
        lineId: id,
        kind,
        variantId,
        quantity,
        ...(BigDecimal.isPositive(received) && {
          carriedOver: new Quantity.Quantity({ amount: received, unit: quantity.unit }),
        }),
        contents,
        expectedOn: Option.orElse(expectedOn, () => order.expectedOn),
        sales,
      };
    },
  ),
});

/** Some of a line, counted in the product's base unit. */
export const movedOf = (
  { id, variantId, contents }: PurchaseOrder.OrderLine,
  quantity: Quantity.Quantity,
): typeof Moved.Type => ({
  lineId: id,
  variantId,
  quantity: Option.match(contents, {
    onNone: () => quantity,
    onSome: ({ amount, unit }) =>
      unit === quantity.unit
        ? quantity
        : new Quantity.Quantity({ amount: BigDecimal.multiply(quantity.amount, amount), unit }),
  }),
});

/**
 * An order was drafted.
 *
 * @example
 * ```ts
 * import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
 *
 * console.log(PurchaseOrderEvent.Created.type); // "purchasing.order.created"
 * ```
 */
export const Created = DomainEvent.make("purchasing.order.created", Named);

/** An order that was not sent changed, or went back to a draft. */
export const Updated = DomainEvent.make("purchasing.order.updated", Named);

/** An order, or an amendment to it, waits for approval. */
export const Submitted = DomainEvent.make(
  "purchasing.order.submitted",
  Schema.Struct({ ...Named.fields, requestId: ApprovalRequest.RequestId }),
);

/** An order was approved. */
export const Approved = DomainEvent.make("purchasing.order.approved", Named);

/** An approver rejected an order, or an amendment to it. */
export const Rejected = DomainEvent.make("purchasing.order.rejected", Named);

/** An order was sent to the supplier: this is what is to come. */
export const Sent = DomainEvent.make("purchasing.order.sent", Expected);

/**
 * An order that another system had was brought in, and the rest of it is to
 * come. Nothing is to be done for what was received or billed there.
 */
export const CarriedOver = DomainEvent.make("purchasing.order.carried-over", Expected);

/** An order that was sent changed, or some of it was cancelled: this is what is to come instead. */
export const Amended = DomainEvent.make("purchasing.order.amended", Expected);

/** The whole of an order was cancelled. */
export const Cancelled = DomainEvent.make("purchasing.order.cancelled", Named);

/** Some of an order arrived, or was inspected. */
export const Received = DomainEvent.make(
  "purchasing.order.received",
  Schema.Struct({
    ...Named.fields,
    reference: Schema.String,
    kind: PurchaseOrder.ReceiptKind,
    /** What the order's status is since. */
    status: PurchaseOrder.Status,
    lines: Schema.Array(
      Schema.Struct({
        ...Moved.fields,
        outcome: PurchaseOrder.Outcome,
        reason: Schema.OptionFromNullOr(Document.ReasonCode),
      }),
    ),
  }),
);

/** The supplier shipped some of an order to the customer. */
export const Shipped = DomainEvent.make(
  "purchasing.order.shipped",
  Schema.Struct({
    ...Named.fields,
    reference: Schema.String,
    lines: Schema.Array(
      Schema.Struct({ ...Moved.fields, sales: Schema.OptionFromNullOr(Document.SalesLink) }),
    ),
  }),
);

/** What was rejected of an order is to go back to the supplier. */
export const ReturnRequested = DomainEvent.make(
  "purchasing.order.return-requested",
  Schema.Struct({
    ...Named.fields,
    reference: Schema.String,
    lines: Schema.Array(
      Schema.Struct({ ...Moved.fields, reason: Schema.OptionFromNullOr(Document.ReasonCode) }),
    ),
  }),
);

/** Finance has a bill or a credit note for some of an order. */
export const Billed = DomainEvent.make(
  "purchasing.order.billed",
  Schema.Struct({
    ...Named.fields,
    kind: PurchaseOrder.Bill.fields.kind,
    reference: Schema.String,
    currency: Currency.CurrencyCode,
    lines: PurchaseOrder.Bill.fields.lines,
  }),
);

/** Some lines of an order were billed for more than was accepted. */
export const OverBilled = DomainEvent.make(
  "purchasing.order.over-billed",
  Schema.Struct({
    ...Named.fields,
    reference: Schema.String,
    lineIds: Schema.Array(PurchaseOrder.LineId),
  }),
);

/** Finance said how much of an order's bill was paid. */
export const PaymentRecorded = DomainEvent.make(
  "purchasing.order.payment-recorded",
  Schema.Struct({
    ...Named.fields,
    /** The bill's reference. */
    reference: Schema.String,
    /** How much of that bill. */
    status: PurchaseOrder.PaymentStatus,
    /** How much of what the order was billed so far. */
    paymentStatus: Schema.OptionFromNullOr(PurchaseOrder.PaymentStatus),
  }),
);

/** An order was closed. */
export const Closed = DomainEvent.make("purchasing.order.closed", Named);

/** A closed order was reopened. */
export const Reopened = DomainEvent.make("purchasing.order.reopened", Named);

/** An order was archived. */
export const Archived = DomainEvent.make("purchasing.order.archived", Named);

/** An order was restored. */
export const Restored = DomainEvent.make("purchasing.order.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Submitted,
  Approved,
  Rejected,
  Sent,
  CarriedOver,
  Amended,
  Cancelled,
  Received,
  Shipped,
  ReturnRequested,
  Billed,
  OverBilled,
  PaymentRecorded,
  Closed,
  Reopened,
  Archived,
  Restored,
]);
