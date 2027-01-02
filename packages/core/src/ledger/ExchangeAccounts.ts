/**
 * What a change of the exchange rate is posted to accounts for. Whatever
 * settles a document in another currency asks the company's
 * `AccountMappings` for the account of the difference, with what
 * {@link partOf} gives.
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `exchange.gain` | what the company gained as a rate moved |
 * | `exchange.loss` | what it lost |
 *
 * Both may go to one account.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Money from "../Money.js";
import * as AccountMapping from "./AccountMapping.js";
import type * as JournalLines from "./JournalLines.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "exchange";

/** What a change of the exchange rate is posted to accounts for. */
export const purposes = {
  /** What the company gained as a rate moved. */
  gain: AccountMapping.Purpose.make(`${MODULE}.gain`),
  /** What it lost. */
  loss: AccountMapping.Purpose.make(`${MODULE}.loss`),
} as const;

/**
 * What exchange differences need accounts for, for the host's
 * `PostingNeeds.layer`. A company may go without, as one that has only its
 * own currency has no differences.
 */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: MODULE, purpose: purposes.gain, kinds: ["income", "expense"], isOptional: true },
  { module: MODULE, purpose: purposes.loss, kinds: ["expense", "income"], isOptional: true },
];

/**
 * The part of a journal that is a gain, or a loss when it is less than zero,
 * in the company's base currency: a gain is a credit.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 *
 * const lost = Money.make(Decimal.make("-12.50"), Currency.make("AUD"));
 * const { purpose, amount } = ExchangeAccounts.partOf(lost);
 * console.log(purpose, BigDecimal.format(amount.amount)); // "exchange.loss" "12.5"
 * ```
 */
export const partOf = (gained: Money.Money): JournalLines.Part => ({
  purpose: Money.isNegative(gained) ? purposes.loss : purposes.gain,
  amount: Money.make(BigDecimal.negate(gained.amount), gained.currency),
});
