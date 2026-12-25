/**
 * The events the commands on payment terms record, each at version 1. A
 * payload carries their id and code.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as PaymentTerm from "./PaymentTerm.js";

/** What every event of payment terms carries. */
export const Payload = Schema.Struct({
  /** The payment terms. */
  paymentTermId: PaymentTerm.PaymentTermId,
  /** Their code. */
  code: PaymentTerm.Code,
});

/** What every event of payment terms carries. */
export type Payload = typeof Payload.Type;

/** The payload of the events of payment terms. */
export const payloadOf = ({ id, code }: Pick<PaymentTerm.PaymentTerm, "id" | "code">): Payload => ({
  paymentTermId: id,
  code,
});

/**
 * Payment terms were created.
 *
 * @example
 * ```ts
 * import * as PaymentTermEvent from "@thomasfosterau/effect-biz/payment-terms/PaymentTermEvent";
 *
 * console.log(PaymentTermEvent.Created.type, PaymentTermEvent.Created.version); // "payment-terms.payment-term.created" 1
 * ```
 */
export const Created = DomainEvent.make("payment-terms.payment-term.created", Payload);

/** Payment terms were updated. */
export const Updated = DomainEvent.make("payment-terms.payment-term.updated", Payload);

/** Payment terms were archived. */
export const Archived = DomainEvent.make("payment-terms.payment-term.archived", Payload);

/** Payment terms were restored. */
export const Restored = DomainEvent.make("payment-terms.payment-term.restored", Payload);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
