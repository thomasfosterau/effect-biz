/**
 * The events recorded of returns, each at version 1. A payload carries ids,
 * numbers, codes, quantities and amounts, never what somebody wrote.
 *
 * {@link Received} tells inventory what to put back or write off, and
 * {@link CreditRequested} tells finance what to credit.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as AuditTrail from "../AuditTrail.js";
import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Line from "./Line.js";
import * as SalesOrder from "./SalesOrder.js";
import * as SalesReturn from "./SalesReturn.js";

/** The payload of every event: which it is, of which order, and whose. */
const Named = Schema.Struct({
  returnId: SalesReturn.SalesReturnId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  orderId: SalesOrder.SalesOrderId,
  customerId: Party.PartyId,
});

/** Some of an order's line that comes back. */
const Moved = Schema.Struct({
  id: SalesReturn.ReturnLineId,
  lineId: Line.LineId,
  reason: SalesReturn.ReasonCode,
  disposition: SalesReturn.Disposition,
  /** How much of the line, in its own unit. */
  quantity: Quantity.Quantity,
  /** What that is in stock: a kit's components, or the variant, in base units. */
  parts: Schema.Array(
    Schema.Struct({
      variantId: Schema.OptionFromNullOr(Product.VariantId),
      quantity: Quantity.Quantity,
    }),
  ),
});

/** What an event says of goods that come back. */
export const Goods = Schema.Struct({ ...Named.fields, lines: Schema.Array(Moved) });

/** What an event says of goods that come back. */
export type Goods = typeof Goods.Type;

/** What every event says of a return. */
export const payloadOf = (each: SalesReturn.SalesReturn): typeof Named.Type => ({
  returnId: each.id,
  number: each.number,
  companyId: each.companyId,
  orderId: each.orderId,
  customerId: each.customerId,
});

/**
 * A return was asked for.
 *
 * @example
 * ```ts
 * import * as SalesReturnEvent from "@thomasfosterau/effect-biz/sales/SalesReturnEvent";
 *
 * console.log(SalesReturnEvent.Requested.type); // "sales.return.requested"
 * ```
 */
export const Requested = DomainEvent.make("sales.return.requested", Named);

/** A return was approved: the goods are on their way. */
export const Approved = DomainEvent.make("sales.return.approved", Goods);

/** A return was rejected. */
export const Rejected = DomainEvent.make("sales.return.rejected", Named);

/** Some goods came back: what of them, and what is to come of them. */
export const Received = DomainEvent.make("sales.return.received", Goods);

/** Finance is to credit a return. */
export const CreditRequested = DomainEvent.make(
  "sales.return.credit-requested",
  Schema.Struct({
    ...Named.fields,
    currency: Currency.CurrencyCode,
    isTaxInclusive: Schema.Boolean,
    /** What to credit of each line, before the fee. */
    lines: SalesReturn.ReturnCredit.fields.charges,
    /** What is kept for restocking. */
    fee: Money.Money,
    /** What is left to give back. */
    total: Money.Money,
  }),
);

/** A return was settled. */
export const Completed = DomainEvent.make(
  "sales.return.completed",
  Schema.Struct({
    ...Named.fields,
    /** The draft order that replaces some of it. */
    replacementOrderId: Schema.OptionFromNullOr(SalesOrder.SalesOrderId),
  }),
);

/** What of an order's goods comes back, for the events that say so. */
export const goodsOf = (each: SalesReturn.SalesReturn, lines: Goods["lines"]): Goods => ({
  ...payloadOf(each),
  lines: Array.filter(lines, ({ id }) => Array.some(each.lines, (line) => line.id === id)),
});

const touches = ({ orderId }: typeof Named.Type) => [
  { entityKind: SalesOrder.ENTITY, entityId: orderId },
];

/**
 * Every event of this module, for `AuditTrail.subscriber`: each also in the
 * trail of the order, and a replacement in the new order's.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Requested, { touches }),
  AuditTrail.tracked(Approved, { touches }),
  AuditTrail.tracked(Rejected, { touches }),
  AuditTrail.tracked(Received, { touches }),
  AuditTrail.tracked(CreditRequested, { touches }),
  AuditTrail.tracked(Completed, {
    touches: (payload) => [
      ...touches(payload),
      ...Array.map(Option.toArray(payload.replacementOrderId), (entityId) => ({
        entityKind: SalesOrder.ENTITY,
        entityId,
      })),
    ],
  }),
]);
