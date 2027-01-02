# Bills in the ledger

`@thomasfosterau/effect-biz/bills/LedgerLink` posts each [bill and credit note](README.md) that is approved to the [general ledger](../ledger/README.md), and takes it back when it is voided. It works with any provider of either.

## Setting it up

```ts
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as LedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as InventoryLedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as InventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = Effect.all([
  LedgerLink.postBills,
  // Where stock is kept too: what goods came at, and what they were billed for.
  InventoryLink.clearReceipts,
  InventoryLedgerLink.postValuations,
]);

// Beneath the ledger: what needs an account, and what keeps a period from closing.
export const ports = Layer.merge(
  PostingNeeds.layer(
    Array.flatten([LedgerLink.needs, InventoryLedgerLink.needs, TaxAccounts.needs]),
  ),
  Layer.unwrap(
    Effect.map(
      Effect.all([LedgerLink.poster, InventoryLink.poster, InventoryLedgerLink.poster]),
      WaitingPostings.layer,
    ),
  ),
);

console.log(LedgerLink.NAME); // bills.post-bills
```

1. **Let it post.** It runs as the system principal `LedgerLink.NAME`, which needs `bill:read`, `purchase-receiving:match`, `product:list`, `account-mapping:read` and `journal:record`.
2. **Map its accounts**, in each company, with [`AccountMappings.set`](../ledger/README.md#which-accounts-modules-post-to-ledgeraccountmappings). `readiness({ module: "bills" })` says what is still missing.

## What it posts

One journal for each bill, on the bill's own day, in the company's own currency. A credit note's is the other way around:

| Purpose | Side | What |
| --- | --- | --- |
| `bills.payable` | Credit | What the supplier is owed, with the tax |
| `inventory.goods-received` | Debit | Goods of an order that are kept in stock |
| `inventory.landed-cost` | Debit | The freight of such goods |
| `bills.expense` | Debit | Everything else, such as rent or a service that was ordered |
| `tax.paid` | Debit | The tax of each code, where it is claimed back |

What goes to one account is one line, or one for each set of `dimensions` that the bill's lines have. Only `bills.expense` and `bills.price-variance` have them: what is owed, the tax and the goods that came are not told apart by them. The amounts are the bill's `base`, and so agree with it to the cent. One in another currency has what each line was in that currency too, and the rate.

A rule for `bills.payable` or `bills.expense` may depend on the `accountCategory` of the supplier's [profile](../party/parties.md#trading-terms-profiles) (`partyCategory`), which the bill keeps as it was when it was last changed or submitted. A rule for `bills.expense` may also depend on the line's `accountCategory`, or its product's (`productCategory`), and one for the tax on the tax code. A rule for any of them may depend on the kind of document, `Bill`. Keep rules for the two of inventory's to `productCategory`, so that goods leave the account they came to.

Voiding posts the opposite, on the day the bill is voided. A bill that comes to nothing has no journal. Make the payable account a control account, so that nobody posts to it by hand.

Approving does not ask the ledger first. When a purpose has no account the posting fails (`ledger.account-mapping-missing`), and waits to be [sent again](../ledger/README.md#when-a-posting-does-not-arrive) once it has one. No period closes meanwhile.

## Goods received and not billed

[Inventory](../inventory/ledger.md) credits `inventory.goods-received` with what goods come at, and their bills debit it. `InventoryLink.clearReceipts` compares the two for each line of an order, and has the difference posted to `bills.price-variance`, so that **goods that were all billed leave nothing there**, in however many parts they came and were billed:

| What happens               | Goods received | Price variance | Payable |
| -------------------------- | -------------- | -------------- | ------- |
| 6 come, ordered at $4      | -24            |                |         |
| 4 of them are billed at $5 | -8             | 4              | -20     |
| 4 more come                | -24            | 4              | -20     |
| The other 6 are billed, $4 | 0              | 4              | -44     |

- **A bill ahead of the goods** debits the account until they come, and is put right as they do.
- **What a change of the exchange rate makes** between the goods and their bill is a part of the variance.
- **Goods that go back** on a [return to the supplier](../purchasing/returns.md) are taken off what was received, and the credit note then clears them. A move that you post by hand counts too, when its `source` is of kind `PurchaseOrder`, with the order's `id` and its line's `lineId`.
- **Goods that an inspection rejects** were received, and stay there until they are billed, or go back.

Each difference is a journal of its own, for the purchase order. `clearReceipts` counts from the first event it is given: give it to the `Dispatcher` before the first receipt.
