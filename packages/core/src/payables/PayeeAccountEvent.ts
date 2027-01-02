/**
 * The events recorded of payees' accounts, each at version 1. A payload
 * carries ids and the currency, and nothing of the account itself, not even
 * how its number ends.
 *
 * See {@link Verified} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as PayeeAccount from "./PayeeAccount.js";

const facts = ["companyId", "payeeId", "currency"] as const;

/** The payload of every event: which account it is, and whose. */
const Payload = Schema.Struct({
  payeeAccountId: PayeeAccount.PayeeAccountId,
  ...Struct.pick(PayeeAccount.PayeeAccount.fields, facts),
});

/** What every event says of an account. */
export const payloadOf = (
  account: Pick<PayeeAccount.PayeeAccount, "id" | (typeof facts)[number]>,
): typeof Payload.Type => ({ payeeAccountId: account.id, ...Struct.pick(account, facts) });

/** Somebody entered an account of a payee. */
export const Added = DomainEvent.make("payables.payee-account.added", Payload);

/**
 * Somebody checked an account, so it may be paid into.
 *
 * @example
 * ```ts
 * import * as PayeeAccountEvent from "@thomasfosterau/effect-biz/payables/PayeeAccountEvent";
 *
 * console.log(PayeeAccountEvent.Verified.type); // "payables.payee-account.verified"
 * ```
 */
export const Verified = DomainEvent.make("payables.payee-account.verified", Payload);

/** An account is not to be paid into any more. */
export const Retired = DomainEvent.make("payables.payee-account.retired", Payload);

/** Somebody was shown an account's numbers. */
export const Revealed = DomainEvent.make("payables.payee-account.revealed", Payload);

/** Every event of payees' accounts, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Added,
  Verified,
  Retired,
  Revealed,
]);
