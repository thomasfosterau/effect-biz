/**
 * The file of a payment batch, for a bank: here a line of text for each
 * payment, which no bank takes. Write the layout that yours asks for.
 */

import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

/** Plain text: who is paid, into which account, how much and for what. */
export const layer = Layer.succeed(BankFiles.BankFiles, {
  write: (batch) => {
    const { number, payments } = Redacted.value(batch);
    const lines = Array.map(payments, ({ payee, amount, references }) =>
      [
        payee.holder,
        payee.account.value,
        BigDecimal.format(amount.amount),
        references.join(" "),
      ].join("\t"),
    );
    return Effect.succeed({
      name: `${number}.txt`,
      mediaType: "text/plain",
      content: Redacted.make(lines.join("\n")),
    });
  },
});
