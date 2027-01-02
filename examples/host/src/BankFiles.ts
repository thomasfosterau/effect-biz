/**
 * The file of a payment batch, for a bank. The Australian company pays by
 * direct entry, from a bank and an account that are made up. The other one
 * gets a line of text for each payment, which no bank takes: write the layout
 * that yours asks for.
 */

import * as DirectEntry from "@thomasfosterau/effect-biz/au/DirectEntry";
import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";
import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Demo from "./Demo.ts";

/** What the Australian company's bank would tell it. */
const payer = DirectEntry.Payer.make({
  institution: "XXX",
  userId: "000000",
  name: "Example Pty Ltd",
  remitter: "Example",
  bsb: Identifiers.Bsb.make("000001"),
  account: Identifiers.BankAccount.make("000123456"),
  isSelfBalanced: true,
});

/** Plain text: who is paid, into which account, how much and for what. */
const linesOf = ({ number, payments }: BankFiles.Batch): BankFiles.BankFile => ({
  name: `${number}.txt`,
  mediaType: "text/plain",
  content: Redacted.make(
    Array.map(payments, ({ payee, amount, references }) =>
      [
        payee.holder,
        payee.account.value,
        BigDecimal.format(amount.amount),
        references.join(" "),
      ].join("\t"),
    ).join("\n"),
  ),
});

/** The layout of each company's bank. */
export const layer = Layer.succeed(BankFiles.BankFiles, {
  write: (batch) => {
    const given = Redacted.value(batch);
    return given.companyId === Demo.australia
      ? DirectEntry.write(payer, batch)
      : Effect.succeed(linesOf(given));
  },
});
