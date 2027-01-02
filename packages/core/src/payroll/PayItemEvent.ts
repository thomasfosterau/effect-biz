/**
 * The events a pay item's commands record, each at version 1. A payload
 * carries ids, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as PayItem from "./PayItem.js";

/** What every event of a pay item carries. */
export const Payload = Schema.Struct({
  /** The pay item. */
  payItemId: PayItem.PayItemId,
});

/** What every event of a pay item carries. */
export type Payload = typeof Payload.Type;

/** The payload of a pay item's events. */
export const payloadOf = ({ id }: Pick<PayItem.PayItem, "id">): Payload => ({
  payItemId: id,
});

/**
 * A pay item was created.
 *
 * @example
 * ```ts
 * import * as PayItemEvent from "@thomasfosterau/effect-biz/payroll/PayItemEvent";
 *
 * console.log(PayItemEvent.Created.type, PayItemEvent.Created.version); // "payroll.pay-item.created" 1
 * ```
 */
export const Created = DomainEvent.make("payroll.pay-item.created", Payload);

/** A pay item was updated. */
export const Updated = DomainEvent.make("payroll.pay-item.updated", Payload);

/** A pay item was archived. */
export const Archived = DomainEvent.make("payroll.pay-item.archived", Payload);

/** A pay item was restored. */
export const Restored = DomainEvent.make("payroll.pay-item.restored", Payload);

/** Every event of a pay item, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
