/**
 * The events recorded of accounts, each at version 1. A payload carries ids.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";

const Named = Schema.Struct({
  accountId: Account.AccountId,
  companyId: Tenancy.CompanyId,
});

/** What every event says of an account. */
export const payloadOf = ({
  id,
  companyId,
}: Pick<Account.Account, "id" | "companyId">): typeof Named.Type => ({
  accountId: id,
  companyId,
});

/**
 * There is a new account.
 *
 * @example
 * ```ts
 * import * as AccountEvent from "@thomasfosterau/effect-biz/ledger/AccountEvent";
 *
 * console.log(AccountEvent.Created.type); // "ledger.account.created"
 * ```
 */
export const Created = DomainEvent.make("ledger.account.created", Named);

/** An account changed. */
export const Updated = DomainEvent.make("ledger.account.updated", Named);

/** An account was archived: nothing posts to it any more. */
export const Archived = DomainEvent.make("ledger.account.archived", Named);

/** An archived account was restored. */
export const Restored = DomainEvent.make("ledger.account.restored", Named);

/** The events of accounts for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
