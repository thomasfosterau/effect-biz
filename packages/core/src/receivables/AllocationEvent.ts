/**
 * The events recorded of allocations, each at version 1. A payload carries
 * ids, dates and amounts.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Allocation from "./Allocation.js";
import * as Receivable from "./Receivable.js";

const facts = ["companyId", "owedId", "creditId", "amount", "base", "creditBase", "on"] as const;

/** The payload of both events: what was set against what, and how much. */
export const Payload = Schema.Struct({
  allocationId: Allocation.AllocationId,
  ...Struct.pick(Allocation.Allocation.fields, facts),
  /** What the customer is in the company's accounts by what is owed, if anything. */
  owedCategory: Schema.optionalKey(Receivable.Text),
  /** What they are by the credit, which may differ: then the amount moves between two accounts. */
  creditCategory: Schema.optionalKey(Receivable.Text),
});

/** The payload of both events. `on` is the day of what happened. */
export type Payload = typeof Payload.Type;

/** What an event says of an allocation, but for what its two receivables say of the customer. */
export const payloadOf = (allocation: Allocation.Allocation): Payload => ({
  allocationId: allocation.id,
  ...Struct.pick(allocation, facts),
});

/**
 * Some of a credit was set against something owed.
 *
 * @example
 * ```ts
 * import * as AllocationEvent from "@thomasfosterau/effect-biz/receivables/AllocationEvent";
 *
 * console.log(AllocationEvent.Created.type); // "receivables.allocation.created"
 * ```
 */
export const Created = DomainEvent.make("receivables.allocation.created", Payload);

/** An allocation was undone, on the day that `on` gives. */
export const Undone = DomainEvent.make("receivables.allocation.undone", Payload);

/** Both events of allocations, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Undone,
]);
