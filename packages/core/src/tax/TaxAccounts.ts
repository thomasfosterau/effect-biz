/**
 * What tax is posted to accounts for. Whatever posts an invoice or a bill
 * asks the company's `ledger/AccountMappings` for the account of each code's
 * tax, with what {@link accountOf} gives.
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `tax.collected` | the tax charged to customers |
 * | `tax.paid` | the tax paid to suppliers that can be claimed |
 *
 * A rule may be for one code, with the fact `taxCode`.
 *
 * @module
 */

import * as AccountMapping from "../ledger/AccountMapping.js";
import type * as TaxCode from "./TaxCode.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "tax";

/** What tax is posted to accounts for. */
export const purposes = {
  /** The tax charged to customers. */
  collected: AccountMapping.Purpose.make(`${MODULE}.collected`),
  /** The tax paid to suppliers that can be claimed. */
  paid: AccountMapping.Purpose.make(`${MODULE}.paid`),
} as const;

/**
 * What tax needs accounts for, for the host's `PostingNeeds.layer`. A company
 * may go without, as one that is not registered for tax has no codes.
 */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: MODULE, purpose: purposes.collected, kinds: ["liability"], isOptional: true },
  { module: MODULE, purpose: purposes.paid, kinds: ["asset", "liability"], isOptional: true },
];

/**
 * What to ask `AccountMappings.resolve` for the account of a code's tax.
 *
 * @example
 * ```ts
 * import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
 *
 * const { purpose, facts } = TaxAccounts.accountOf({ code: "GST", use: "sales" });
 * console.log(purpose, facts.taxCode); // "tax.collected" "GST"
 * ```
 */
export const accountOf = ({
  code,
  use,
}: Pick<TaxCode.TaxCode, "code" | "use">): Required<AccountMapping.ResolveInput> => ({
  purpose: use === "sales" ? purposes.collected : purposes.paid,
  facts: { taxCode: code },
});
