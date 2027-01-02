# Work orders in the ledger

`@thomasfosterau/effect-biz/manufacturing/LedgerLink` posts what [work orders cost](README.md#what-one-cost) to the [general ledger](../ledger/README.md). It works with any provider of either.

It goes with [inventory's own link](../inventory/ledger.md), which posts the stock that an order takes and makes. Use both, or work in progress never comes to nothing.

## Setting it up

```ts
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as InventoryLedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as LedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [InventoryLedgerLink.postValuations, LedgerLink.postCosts];

// Beneath the ledger: what needs an account, and what keeps a period from closing.
export const ports = Layer.merge(
  PostingNeeds.layer(Array.appendAll(InventoryLedgerLink.needs, LedgerLink.needs)),
  Layer.unwrap(
    Effect.map(Effect.all([InventoryLedgerLink.poster, LedgerLink.poster]), WaitingPostings.layer),
  ),
);

console.log(LedgerLink.NAME); // manufacturing.post-costs
```

1. **Let it post.** It runs as the system principal `LedgerLink.NAME`, which needs `work-order:cost`, `account-mapping:read` and `journal:record`.
2. **Map its accounts**, in each company that makes something, with [`AccountMappings.set`](../ledger/README.md#which-accounts-modules-post-to-ledgeraccountmappings): inventory's `work-in-progress`, and these five. All of them are optional, so `readiness` is silent about them.

## What it posts

One journal for each cost that an order records, on the day it was recorded where the company is.

| What happened | Debit | Credit |
| --- | --- | --- |
| Time was reported | `inventory.work-in-progress` | `manufacturing.labour`, `.machine`, `.overhead` |
| Something was used that is never in stock | `inventory.work-in-progress` | `manufacturing.consumables` |
| An order was closed that cost more than what it made is worth | `manufacturing.variance` | `inventory.work-in-progress` |

Time that is taken back posts the opposite, and so does closing an order that cost less.

`labour`, `machine` and `overhead` take an expense or a liability account. Map them to the expense that wages, power and rent are posted to, and what the orders absorb comes off it.

Inventory debits work in progress for the stock that an order takes, and credits it for what the order makes. Closing an order takes out what is left, so the balance of the account is what the orders that aren't closed have cost beyond what they made.

A rule may depend on the warehouse and the kind of document.
