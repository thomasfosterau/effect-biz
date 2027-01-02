/**
 * The events recorded of sales orders, each at version 1. A payload carries
 * ids, numbers, codes, quantities and amounts, never a name, an address or
 * what somebody wrote.
 *
 * {@link Confirmed}, {@link CarriedOver}, {@link Released} and {@link Amended} carry the whole of
 * what is to be fulfilled, so inventory reads nothing to reserve it: after
 * each, what an order needs is what the event says, less what has shipped.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as DimensionSet from "../DimensionSet.js";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";
import * as SalesOrder from "./SalesOrder.js";

/** The payload of every event: which it is, and whose. */
const Named = Schema.Struct({
  orderId: SalesOrder.SalesOrderId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  customerId: Party.PartyId,
});

/** What there is to fulfil of a line. */
const Work = Schema.Struct({
  lineId: Line.LineId,
  kind: Line.Kind,
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  dimensions: DimensionSet.Field,
  /** What to ship or do, in base units, what has shipped included. */
  parts: Schema.Array(
    Schema.Struct({
      variantId: Schema.OptionFromNullOr(Product.VariantId),
      productId: Schema.OptionFromNullOr(Product.ProductId),
      quantity: Quantity.Quantity,
      /** What of it had left before the order was brought in from another system, if any. */
      carriedOver: Schema.optionalKey(Quantity.Quantity),
    }),
  ),
});

const Fulfilment = Schema.Struct({
  ...Named.fields,
  quotationId: Schema.OptionFromNullOr(Quotation.QuotationId),
  /** Who receives it. */
  shipToId: Party.PartyId,
  warehouseId: Schema.OptionFromNullOr(Schema.String),
  shippingMethod: Schema.OptionFromNullOr(Schema.String),
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  shouldShipComplete: Schema.Boolean,
  lines: Schema.Array(Work),
});

const Charged = Schema.Struct({
  ...Named.fields,
  currency: Currency.CurrencyCode,
  isTaxInclusive: Schema.Boolean,
  /** What to invoice or credit of each line. */
  lines: Schema.Array(
    Schema.Struct({
      ...SalesOrder.Charge.fields,
      unit: Quantity.UnitCode,
      variantId: Schema.OptionFromNullOr(Product.VariantId),
      taxCategory: Schema.OptionFromNullOr(Schema.String),
      dimensions: DimensionSet.Field,
    }),
  ),
});

/** What every event says of an order. */
export const payloadOf = (order: SalesOrder.SalesOrder): typeof Named.Type => ({
  orderId: order.id,
  number: order.number,
  companyId: order.companyId,
  customerId: order.customerId,
});

/** What the events that ask for an order to be fulfilled say of it, or of some of its lines. */
export const fulfilmentOf = (
  order: SalesOrder.SalesOrder,
  lines: ReadonlyArray<SalesOrder.OrderLine> = order.lines,
): typeof Fulfilment.Type => ({
  ...payloadOf(order),
  quotationId: order.quotationId,
  shipToId: order.shipTo.partyId,
  warehouseId: order.warehouseId,
  shippingMethod: order.shippingMethod,
  requestedOn: order.requestedOn,
  shouldShipComplete: order.shouldShipComplete,
  lines: Array.map(lines, ({ id, kind, requestedOn, dimensions, parts }) => ({
    lineId: id,
    kind,
    dimensions,
    requestedOn: Option.orElse(requestedOn, () => order.requestedOn),
    parts: Array.map(parts, ({ variantId, productId, quantity, carriedOver }) => ({
      variantId,
      productId,
      quantity,
      ...(carriedOver !== undefined && {
        carriedOver: new Quantity.Quantity({ amount: carriedOver, unit: quantity.unit }),
      }),
    })),
  })),
});

/** What the events about invoices and credits say of the lines they are for. */
export const chargedOf = (
  order: SalesOrder.SalesOrder,
  charges: ReadonlyArray<SalesOrder.Charge>,
): typeof Charged.Type => ({
  ...payloadOf(order),
  currency: order.currency,
  isTaxInclusive: order.isTaxInclusive,
  lines: Array.flatMap(charges, (charge) =>
    Array.map(
      Array.filter(order.lines, ({ id }) => id === charge.lineId),
      ({ quantity, variantId, taxCategory, dimensions }) => ({
        ...charge,
        unit: quantity.unit,
        variantId,
        taxCategory,
        dimensions,
      }),
    ),
  ),
});

/**
 * An order was drafted.
 *
 * @example
 * ```ts
 * import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
 *
 * console.log(SalesOrderEvent.Created.type); // "sales.order.created"
 * ```
 */
export const Created = DomainEvent.make(
  "sales.order.created",
  Schema.Struct({ ...Named.fields, quotationId: Schema.OptionFromNullOr(Quotation.QuotationId) }),
);

/** An order that nobody was told to fulfil yet changed. */
export const Updated = DomainEvent.make("sales.order.updated", Named);

/** An order is to be fulfilled: it was confirmed, and whatever held it was released. */
export const Confirmed = DomainEvent.make("sales.order.confirmed", Fulfilment);

/**
 * An order that another system had was brought in, and the rest of it is to be
 * fulfilled. Nothing is to be done for what was shipped or invoiced there.
 */
export const CarriedOver = DomainEvent.make("sales.order.carried-over", Fulfilment);

/** Suppliers are to ship some lines of an order to the customer, for purchasing to order. */
export const DropshipRequested = DomainEvent.make("sales.order.dropship-requested", Fulfilment);

/** An order was put on hold: nothing more of it is to be reserved or shipped. */
export const Held = DomainEvent.make(
  "sales.order.held",
  Schema.Struct({ ...Named.fields, kinds: Schema.Array(SalesOrder.HoldKind) }),
);

/** The last hold on an order that was being fulfilled was released: go on with it. */
export const Released = DomainEvent.make("sales.order.released", Fulfilment);

/** A confirmed order changed, or some of it was cancelled. */
export const Amended = DomainEvent.make("sales.order.amended", Fulfilment);

/** An order was cancelled with nothing of it fulfilled: what is reserved for it is free. */
export const Cancelled = DomainEvent.make("sales.order.cancelled", Named);

/** Some of an order was reserved, picked, shipped or delivered. */
export const Progressed = DomainEvent.make(
  "sales.order.progressed",
  Schema.Struct({ ...Named.fields, status: SalesOrder.Status }),
);

/** An order names other parties than it did, as some of them were merged. */
export const Repointed = DomainEvent.make("sales.order.repointed", Named);

/** All of an order is fulfilled. */
export const Fulfilled = DomainEvent.make("sales.order.fulfilled", Named);

/** An order was closed. */
export const Closed = DomainEvent.make("sales.order.closed", Named);

/** A closed order was reopened. */
export const Reopened = DomainEvent.make("sales.order.reopened", Named);

/** A milestone of an order was reached. */
export const MilestoneReached = DomainEvent.make(
  "sales.order.milestone-reached",
  Schema.Struct({ ...Named.fields, milestoneId: SalesOrder.MilestoneId }),
);

/** Finance is to invoice some of an order. It reads the order for whom to bill. */
export const InvoiceRequested = DomainEvent.make(
  "sales.order.invoice-requested",
  Schema.Struct({ ...Charged.fields, requestId: SalesOrder.InvoiceRequestId }),
);

/** Finance raised the invoice that was asked for. */
export const Invoiced = DomainEvent.make(
  "sales.order.invoiced",
  Schema.Struct({
    ...Charged.fields,
    requestId: SalesOrder.InvoiceRequestId,
    reference: Schema.String,
  }),
);

/** What was asked for is not to be invoiced after all. */
export const InvoiceWithdrawn = DomainEvent.make(
  "sales.order.invoice-withdrawn",
  Schema.Struct({ ...Named.fields, requestId: SalesOrder.InvoiceRequestId }),
);

/** Some of what was invoiced was credited. */
export const Credited = DomainEvent.make(
  "sales.order.credited",
  Schema.Struct({ ...Charged.fields, reference: Schema.String }),
);

/** Finance said how much of an order was paid. */
export const PaymentRecorded = DomainEvent.make(
  "sales.order.payment-recorded",
  Schema.Struct({ ...Named.fields, status: SalesOrder.PaymentStatus }),
);

/** An order was archived. */
export const Archived = DomainEvent.make("sales.order.archived", Named);

/** An order was restored. */
export const Restored = DomainEvent.make("sales.order.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Confirmed,
  CarriedOver,
  DropshipRequested,
  Held,
  Released,
  Amended,
  Cancelled,
  Progressed,
  Repointed,
  Fulfilled,
  Closed,
  Reopened,
  MilestoneReached,
  InvoiceRequested,
  Invoiced,
  InvoiceWithdrawn,
  Credited,
  PaymentRecorded,
  Archived,
  Restored,
]);
