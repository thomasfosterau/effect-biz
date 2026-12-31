/**
 * The accounts that ask for approvals and give them.
 *
 * See {@link Account} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";

/**
 * One of the host's accounts, as effect-auth names a principal. effect-biz
 * authenticates nobody: the host says which account a request is from.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Account from "@thomasfosterau/effect-biz/workflow/Account";
 *
 * const sam: Account.Account = { type: "User", id: "sam" };
 * console.log(Schema.is(Account.Account)(sam)); // true
 * ```
 */
export const Account = Schema.Struct({
  /** The principal's entity type: `"User"`. */
  type: Schema.NonEmptyString,
  /** The host's id for it. */
  id: Schema.NonEmptyString,
});

/** One of the host's accounts. */
export type Account = typeof Account.Type;

/** At least one account, none of them twice. */
export const Accounts = Schema.NonEmptyArray(Account).check(
  Schema.makeFilter(
    (accounts: ReadonlyArray<Account>) => Array.dedupe(accounts).length === accounts.length,
    {
      identifier: "Accounts_distinct",
      title: "Distinct accounts",
      description: "Accounts that are each named once",
      expected: "accounts that are each named once",
    },
  ),
);

/** At least one account, none of them twice. */
export type Accounts = typeof Accounts.Type;
