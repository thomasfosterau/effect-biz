/**
 * The events recorded of payment batches, each at version 1. A payload
 * carries ids, dates and amounts, never an account, a reference or a reason.
 * What a payment does to a payable is in the payable's own events.
 *
 * See {@link Exported} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as Payable from "./Payable.js";
import * as PaymentBatch from "./PaymentBatch.js";

const facts = ["companyId", "number", "currency", "payOn", "total"] as const;

/** The payload of most events: which batch it is, when it is paid and what it comes to. */
const Payload = Schema.Struct({
  paymentBatchId: Payable.PaymentBatchId,
  ...Struct.pick(PaymentBatch.PaymentBatch.fields, facts),
});

/** What every event says of a batch. */
export const payloadOf = (batch: PaymentBatch.PaymentBatch): typeof Payload.Type => ({
  paymentBatchId: batch.id,
  ...Struct.pick(batch, facts),
});

/** Somebody began a batch. */
export const Created = DomainEvent.make("payables.payment-batch.created", Payload);

/** A batch is a draft that changed, or is one again. */
export const Updated = DomainEvent.make("payables.payment-batch.updated", Payload);

/** A batch waits for approval. */
export const Submitted = DomainEvent.make(
  "payables.payment-batch.submitted",
  Schema.Struct({ ...Payload.fields, requestId: ApprovalRequest.RequestId }),
);

/** A batch may be exported. */
export const Approved = DomainEvent.make("payables.payment-batch.approved", Payload);

/** A batch was not approved. */
export const Rejected = DomainEvent.make("payables.payment-batch.rejected", Payload);

/**
 * Somebody was given the file of a batch, which has the bank details in it:
 * each time, not only the first.
 *
 * @example
 * ```ts
 * import * as PaymentBatchEvent from "@thomasfosterau/effect-biz/payables/PaymentBatchEvent";
 *
 * console.log(PaymentBatchEvent.Exported.type); // "payables.payment-batch.exported"
 * ```
 */
export const Exported = DomainEvent.make("payables.payment-batch.exported", Payload);

/** The bank paid a batch: `paid` of it, on a day. */
export const Completed = DomainEvent.make(
  "payables.payment-batch.completed",
  Schema.Struct({
    ...Payload.fields,
    on: CalendarDate.CalendarDate,
    /** What the payments that went through come to. */
    paid: Money.Money,
  }),
);

/** A batch was dropped before it was exported. */
export const Cancelled = DomainEvent.make("payables.payment-batch.cancelled", Payload);

/** The money of a payment came back. */
export const PaymentReturned = DomainEvent.make(
  "payables.payment-batch.payment-returned",
  Schema.Struct({
    ...Payload.fields,
    paymentId: Payable.PaymentId,
    payeeId: Party.PartyId,
    on: CalendarDate.CalendarDate,
    /** What came back. */
    amount: Money.Money,
  }),
);

/** Every event of payment batches, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Submitted,
  Approved,
  Rejected,
  Exported,
  Completed,
  Cancelled,
  PaymentReturned,
]);
