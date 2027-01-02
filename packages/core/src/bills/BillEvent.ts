/**
 * The events recorded of bills, each at version 1. A payload carries ids,
 * numbers, dates, quantities and amounts, never a name, an address or what
 * somebody wrote.
 *
 * {@link Approved} and {@link Voided} say what was charged for each line of an
 * order, for whatever keeps the order.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Document from "../purchasing/Document.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as Bill from "./Bill.js";

/** The payload of every event: which it is, and whose. */
const Named = Schema.Struct({
  billId: Bill.BillId,
  kind: Bill.Kind,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  supplierId: Party.PartyId,
});

/** What a bill that counts comes to. */
const Charged = Schema.Struct({
  ...Named.fields,
  date: CalendarDate.CalendarDate,
  dueOn: CalendarDate.CalendarDate,
  /** What it comes to, with the tax. */
  total: Money.Money,
  /** The return to the supplier that a credit note is for, if it names one. */
  returnId: Schema.optionalKey(Document.PurchaseReturnId),
  /** What of it is for orders. */
  ordered: Schema.Array(
    Schema.Struct({
      ...Bill.OrderLink.fields,
      quantity: Quantity.Quantity,
      /** What it comes to, before tax. */
      net: Money.Money,
    }),
  ),
});

/** What every event says of a bill. */
export const payloadOf = ({
  id,
  kind,
  number,
  companyId,
  supplierId,
}: Bill.Bill): typeof Named.Type => ({ billId: id, kind, number, companyId, supplierId });

/** What the events of a bill that counts, or no longer does, say of it. */
export const chargedOf = (bill: Bill.Bill): typeof Charged.Type => ({
  ...payloadOf(bill),
  date: bill.date,
  dueOn: bill.dueOn,
  total: bill.total,
  ...(Option.isSome(bill.returnId) && { returnId: bill.returnId.value }),
  ordered: Array.flatMap(bill.lines, ({ id, order, quantity }) =>
    Option.toArray(
      Option.zipWith(
        order,
        Array.findFirst(bill.tax.lines, (taxed) => taxed.id === id),
        (link, { net }) => ({ ...link, quantity, net }),
      ),
    ),
  ),
});

/**
 * A bill was entered.
 *
 * @example
 * ```ts
 * import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
 *
 * console.log(BillEvent.Created.type); // "bills.bill.created"
 * ```
 */
export const Created = DomainEvent.make("bills.bill.created", Named);

/** A draft changed, or a bill went back to one. */
export const Updated = DomainEvent.make("bills.bill.updated", Named);

/** A bill waits for approval. */
export const Submitted = DomainEvent.make(
  "bills.bill.submitted",
  Schema.Struct({ ...Named.fields, requestId: ApprovalRequest.RequestId }),
);

/** A bill was approved: it is to be paid, or a credit note to be taken off. */
export const Approved = DomainEvent.make("bills.bill.approved", Charged);

/** An approver rejected a bill, which is a draft again. */
export const Rejected = DomainEvent.make("bills.bill.rejected", Named);

/** A bill was voided. Whatever followed from its approval is to be undone, if it had one. */
export const Voided = DomainEvent.make(
  "bills.bill.voided",
  Schema.Struct({ ...Charged.fields, wasApproved: Schema.Boolean }),
);

/** The company disputes an approved bill, which is not to be paid until {@link DisputeEnded}. */
export const Disputed = DomainEvent.make("bills.bill.disputed", Named);

/** A dispute ended: the bill is to be paid again. One that is voided ends with {@link Voided}. */
export const DisputeEnded = DomainEvent.make("bills.bill.dispute-resolved", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Submitted,
  Approved,
  Rejected,
  Disputed,
  DisputeEnded,
  Voided,
]);
