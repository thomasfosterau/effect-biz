/**
 * The event recorded of a company's account mapping, at version 1. Its
 * payload carries ids and codes.
 *
 * See {@link Changed} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as AccountMapping from "./AccountMapping.js";

const Payload = Schema.Struct({
  companyId: Tenancy.CompanyId,
  /** The rules that are new, or give another account. */
  set: Schema.Array(AccountMapping.Rule),
  /** The rules that are gone, or gave another account. */
  removed: Schema.Array(AccountMapping.Rule),
});

/**
 * Rules were set or taken away.
 *
 * @example
 * ```ts
 * import * as AccountMappingEvent from "@thomasfosterau/effect-biz/ledger/AccountMappingEvent";
 *
 * console.log(AccountMappingEvent.Changed.type); // "ledger.account-mapping.changed"
 * ```
 */
export const Changed = DomainEvent.make("ledger.account-mapping.changed", Payload);

/** What the event says of the rules a company had, and has now. */
export const payloadOf = (
  companyId: Tenancy.CompanyId,
  before: ReadonlyArray<AccountMapping.Rule>,
  after: ReadonlyArray<AccountMapping.Rule>,
): typeof Payload.Type => ({
  companyId,
  set: Array.difference(after, before),
  removed: Array.difference(before, after),
});

/** The event of account mappings for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([Changed]);
