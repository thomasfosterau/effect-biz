/**
 * The events a contract's commands record, each at version 1. A payload
 * carries ids, the names of terms, and whether days that are past changed:
 * never a date, a rate or other personal data. A subscriber that needs one
 * reads the contract.
 *
 * Payroll pays back what it must by `isBackdated`: see {@link Varied}.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";

/** What every event of a contract carries. */
export const Payload = Schema.Struct({
  /** The contract. */
  contractId: EmploymentContract.EmploymentContractId,
  /** The employee. */
  employeeId: Employee.EmployeeId,
  /** Whether it changed the terms of a day before the one it happened on, in the company's time zone. */
  isBackdated: Schema.Boolean,
});

/** What every event of a contract carries. */
export type Payload = typeof Payload.Type;

/** A contract started, from a day that may be to come. */
export const Started = DomainEvent.make("hr.contract.started", Payload);

/**
 * A contract's terms changed from a day on: `changed` names those that did on
 * that day. The contract's `variations` has the day, under `variationId`.
 *
 * @example
 * ```ts
 * import * as EmploymentContractEvent from "@thomasfosterau/effect-biz/hr/EmploymentContractEvent";
 *
 * const { Varied } = EmploymentContractEvent;
 * console.log(Varied.type, Varied.version); // "hr.contract.varied" 1
 * ```
 */
export const Varied = DomainEvent.make(
  "hr.contract.varied",
  Schema.Struct({
    ...Payload.fields,
    variationId: EmploymentContract.VariationId,
    changed: Schema.Array(EmploymentContract.Term),
  }),
);

/** A contract was given a last day, or another one. It may be to come. */
export const Ended = DomainEvent.make("hr.contract.ended", Payload);

/** A contract that was to end, or had ended, goes on after all. */
export const Reopened = DomainEvent.make("hr.contract.reopened", Payload);

/** A contract was archived, and applies to no day. */
export const Archived = DomainEvent.make("hr.contract.archived", Payload);

/** A contract was restored, and applies again. */
export const Restored = DomainEvent.make("hr.contract.restored", Payload);

/** Every event of a contract, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Started,
  Varied,
  Ended,
  Reopened,
  Archived,
  Restored,
]);
