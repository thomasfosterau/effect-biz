/**
 * The events recorded of customers' payments and refunds, each at version 1.
 * A payload carries ids, numbers, days and amounts, never a name, a reference
 * or an external key.
 *
 * See {@link Recorded} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as CustomerPayment from "./CustomerPayment.js";
import * as Receivable from "./Receivable.js";

const facts = [
  "companyId",
  "customerId",
  "kind",
  "number",
  "date",
  "amount",
  "base",
  "rate",
  "method",
] as const;

/** The payload of both events: which payment or refund it is, whose, and how much. */
export const Payload = Schema.Struct({
  customerPaymentId: CustomerPayment.CustomerPaymentId,
  ...Struct.pick(CustomerPayment.CustomerPayment.fields, facts),
  /** What the customer was in the company's accounts, if anything. */
  accountCategory: Schema.optionalKey(Receivable.Text),
});

/** The payload of both events. */
export type Payload = typeof Payload.Type;

/** What both events say of a payment or a refund. */
export const payloadOf = (payment: CustomerPayment.CustomerPayment): Payload => ({
  customerPaymentId: payment.id,
  ...Struct.pick(payment, facts),
  ...Option.match(payment.accountCategory, {
    onNone: () => ({}),
    onSome: (accountCategory) => ({ accountCategory }),
  }),
});

/**
 * A payment was received, or a refund made.
 *
 * @example
 * ```ts
 * import * as CustomerPaymentEvent from "@thomasfosterau/effect-biz/receivables/CustomerPaymentEvent";
 *
 * console.log(CustomerPaymentEvent.Recorded.type); // "receivables.customer-payment.recorded"
 * ```
 */
export const Recorded = DomainEvent.make("receivables.customer-payment.recorded", Payload);

/** A payment or a refund was taken back: it never happened, or the bank reversed it. */
export const Voided = DomainEvent.make(
  "receivables.customer-payment.voided",
  Schema.Struct({
    ...Payload.fields,
    /** The day it counts from. */
    on: CalendarDate.CalendarDate,
  }),
);

/** Both events of payments and refunds, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Recorded,
  Voided,
]);
