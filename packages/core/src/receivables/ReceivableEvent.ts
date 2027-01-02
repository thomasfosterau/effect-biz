/**
 * The events recorded of receivables, each at version 1. A payload carries
 * ids, dates and amounts, never a name.
 *
 * See {@link Settled} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Receivable from "./Receivable.js";

const facts = [
  "companyId",
  "customerId",
  "kind",
  "entityKind",
  "entityId",
  "instalment",
  "amount",
  "dueOn",
] as const;

/** The payload of every event: which receivable it is, whose, and the document it follows from. */
export const Payload = Schema.Struct({
  receivableId: Receivable.ReceivableId,
  ...Struct.pick(Receivable.Receivable.fields, facts),
});

/** The payload of every event. */
export type Payload = typeof Payload.Type;

/** What every event says of a receivable. */
export const payloadOf = (receivable: Receivable.Receivable): Payload => ({
  receivableId: receivable.id,
  ...Struct.pick(receivable, facts),
});

const Dated = Schema.Struct({
  ...Payload.fields,
  /** The day it counts from. */
  on: CalendarDate.CalendarDate,
});

/** A customer is to pay something, or has a credit. */
export const Recorded = DomainEvent.make("receivables.receivable.recorded", Payload);

/**
 * Nothing is left of a receivable: it is paid, or the credit is used up. `on`
 * is the day of the allocation that took the last of it.
 *
 * @example
 * ```ts
 * import * as ReceivableEvent from "@thomasfosterau/effect-biz/receivables/ReceivableEvent";
 *
 * console.log(ReceivableEvent.Settled.type); // "receivables.receivable.settled"
 * ```
 */
export const Settled = DomainEvent.make("receivables.receivable.settled", Dated);

/** Some of a receivable that was settled is left again, as an allocation was undone. */
export const Reopened = DomainEvent.make("receivables.receivable.reopened", Dated);

/** A receivable counts no more, as its document was taken back. */
export const Cancelled = DomainEvent.make("receivables.receivable.cancelled", Dated);

/** Every event of receivables, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Recorded,
  Settled,
  Reopened,
  Cancelled,
]);
