# Payments in the ledger

`@thomasfosterau/effect-biz/payables/LedgerLink` posts each payment that the bank made to the [general ledger](../ledger/README.md), and takes it back when its money comes back. It works with any provider of either.

## Setting it up

```ts
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as LedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = Effect.all([
  BillLedgerLink.postBills,
  // What the payables of each kind of document were posted to.
  LedgerLink.postPayments({ Bill: BillLedgerLink.purposes.payable }),
]);

// Beneath the ledger: what needs an account, and what keeps a period from closing.
export const ports = Layer.merge(
  PostingNeeds.layer(
    Array.flatten([BillLedgerLink.needs, LedgerLink.needs, ExchangeAccounts.needs]),
  ),
  Layer.unwrap(
    Effect.map(BillLedgerLink.poster, (bills) => WaitingPostings.layer([bills, LedgerLink.poster])),
  ),
);

console.log(LedgerLink.NAME); // payables.post-payments
```

1. **Say what was owed where.** Payables know no document but by its kind, so the host gives the purpose that each kind was posted to. One that is not named fails the posting (`payables.no-purpose`).
2. **Let it post.** It runs as the system principal `LedgerLink.NAME`, which needs `payment-batch:read`, `payable:read`, `account-mapping:read` and `journal:record`.
3. **Map its accounts**, in each company, with [`AccountMappings.set`](../ledger/README.md#which-accounts-modules-post-to-ledgeraccountmappings).

## What it posts

One journal for each payment of a [batch](README.md#payment-batches) that was confirmed, on the day that the bank paid it, in the company's own currency:

| Purpose | Side | What |
| --- | --- | --- |
| `bills.payable`, or what the host gave | Debit | What the payment took off what was owed, less the credits |
| `payables.bank` | Credit | What it cost |
| `exchange.loss` or `exchange.gain` | Either | What the exchange rate made of it since the document |

What is taken off is at the rate of the document, which is what was posted when it was approved. The last payment of a payable takes all that is left of that, so **a bill that is paid in parts at other rates leaves nothing** on the payable account. What the payment cost is at the rate that the batch was confirmed with. The bank and the payable lines have what they were in the batch's currency too.

A payment that was rejected has no journal. One that came back is taken back whole, the exchange difference too, on that day.

A rule for what was owed may depend on the kind of document, `Bill`, and on what the supplier is in the accounts (`partyCategory`), which is as it was when the bill was approved, so that a payment comes off the account that the bill is on. One for the bank may depend on `PaymentBatch`. What was paid of a bill that was voided since is posted as that bill was.

Confirming does not ask the ledger first. When a purpose has no account the posting fails (`ledger.account-mapping-missing`), and waits to be [sent again](../ledger/README.md#when-a-posting-does-not-arrive) once it has one. No period closes meanwhile.
