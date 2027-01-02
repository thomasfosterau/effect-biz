/**
 * The events recorded of payables, each at version 1. A payload carries ids,
 * dates and amounts, never a name, the payee's reference or what somebody
 * wrote.
 *
 * See {@link Recorded} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Money from "../Money.js";
import * as Payable from "./Payable.js";

const facts = ["companyId", "payeeId", "kind", "entityKind", "entityId", "instalment"] as const;

/** The payload of every event: which payable it is, whose, and the document it follows from. */
const Payload = Schema.Struct({
  payableId: Payable.PayableId,
  ...Struct.pick(Payable.Payable.fields, facts),
});

/** What every event says of a payable. */
export const payloadOf = (payable: Payable.Payable): typeof Payload.Type => ({
  payableId: payable.id,
  ...Struct.pick(payable, facts),
});

const Amounts = Schema.Struct({
  ...Payload.fields,
  ...Struct.pick(Payable.Payable.fields, ["amount", "dueOn"]),
});

/** What the event of a new payable, or of one that is owed no more, says of it. */
export const amountsOf = (payable: Payable.Payable): typeof Amounts.Type => ({
  ...payloadOf(payable),
  ...Struct.pick(payable, ["amount", "dueOn"]),
});

/**
 * Something is to be paid, or a payee gave a credit.
 *
 * @example
 * ```ts
 * import * as PayableEvent from "@thomasfosterau/effect-biz/payables/PayableEvent";
 *
 * console.log(PayableEvent.Recorded.type); // "payables.payable.recorded"
 * ```
 */
export const Recorded = DomainEvent.make("payables.payable.recorded", Amounts);

/** A payable is owed no more, as its document was taken back. */
export const Cancelled = DomainEvent.make("payables.payable.cancelled", Amounts);

/** A payable is not to be paid for now: somebody held it, or its document is disputed. */
export const Held = DomainEvent.make("payables.payable.held", Payload);

/** A payable that was held may be paid again: nobody holds it, and its document is not disputed. */
export const Released = DomainEvent.make("payables.payable.released", Payload);

const Settling = Schema.Struct({
  ...Payload.fields,
  paymentBatchId: Payable.PaymentBatchId,
  paymentId: Payable.PaymentId,
  /** What the payment takes off, or what is owed again. */
  amount: Money.Money,
  /** What that is of the payable's base amount, at the rate of its document. */
  base: Money.Money,
  /** The day it counts from. */
  on: CalendarDate.CalendarDate,
  /** What is left of it since. */
  outstanding: Money.Money,
});

/** What the event of a payment says of a payable. */
export const settlingOf = (
  payable: Payable.Payable,
  { batchId, paymentId, amount, base }: Payable.Settlement,
  on: CalendarDate.CalendarDate,
): typeof Settling.Type => ({
  ...payloadOf(payable),
  paymentBatchId: batchId,
  paymentId,
  amount,
  base,
  on,
  outstanding: payable.outstanding,
});

/** A payment took something off a payable: all that is left of it, or a part. */
export const Settled = DomainEvent.make("payables.payable.settled", Settling);

/** A payment came back, so what it took off is owed again. */
export const Reopened = DomainEvent.make("payables.payable.reopened", Settling);

/** Every event of payables, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Recorded,
  Cancelled,
  Held,
  Released,
  Settled,
  Reopened,
]);
