# Bank files (direct entry, or ABA)

`./au/DirectEntry` writes a [payment batch](../payables/README.md) as the file that Australian banks take payments by, for suppliers and staff alike. It fills `payables/BankFiles`.

```ts
import { Effect, Layer } from "effect";
import * as DirectEntry from "@thomasfosterau/effect-biz/au/DirectEntry";
import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";

// What your bank told you. Keep it with the rest of your configuration.
const payer = DirectEntry.Payer.make({
  institution: "NAB",
  userId: "000000",
  name: "Example Pty Ltd",
  remitter: "Example",
  bsb: Identifiers.Bsb.make("000001"),
  account: Identifiers.BankAccount.make("000123456"),
  isSelfBalanced: true,
});

// Provide it to `Payables.layer`. It is asked for each company that pays.
const layer = DirectEntry.layer((_companyId) => Effect.succeed(payer));

console.log(Layer.isLayer(layer)); // true
```

## What to ask your bank

- The abbreviation it goes by, and your User ID (also called an APCA or direct entry number), with the name that is registered for it.
- Whether the file has to balance itself, which is `isSelfBalanced`. Then its last payment line takes the total from your account. Bank of Queensland requires it, and other banks may refuse it.
- **To check a test file before you pay anybody with one.** The layout was written from two banks' specifications, and no bank has taken a file of it yet.

## Payees

Enter a payee's account under the schemes `AU.BANK-ACCOUNT` (two to nine digits) and, as its `bank`, `AU.BSB` (six digits). With `Australia.locale` provided, both are checked when they are entered. Neither has a check digit, so a wrong number that is well formed passes: have somebody [verify](../payables/README.md) each account.

An account with more than nine digits can't be paid by direct entry.

## What is in the file

- The payee's statement shows `remitter`, and the references of what is paid if they fit in 18 characters. Otherwise it shows the batch's number.
- A name longer than 32 characters is cut. Accents are dropped, and a character that the layout has no place for becomes a full stop.
- Set `kind: "pay"` for a company whose batches are wages, so that the bank marks them as pay.
- Tax withheld from dividends and interest is not written.

Anything that can't be paid this way is refused, with the payment's id and nothing of the payee: another currency, a fraction of a cent, more than $99,999,999.99, or an account under another scheme.

## Sources

Read on 2 January 2027: [NAB's specification](https://www.nab.com.au/content/dam/nab/documents/guides/banking/nab-connect-australian-direct-entry-payments-and-dishonour-report.pdf) and [BOQ's](https://boq.com.au/content/dam/boq/files/help-and-support/internet-and-apps/direct-entry-file-specification.pdf).
