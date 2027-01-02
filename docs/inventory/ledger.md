# Stock in the ledger

`@thomasfosterau/effect-biz/inventory/LedgerLink` posts what changes [what stock is worth](valuation.md) to the [general ledger](../ledger/README.md), and says whether the two agree. It works with any provider of either.

## Setting it up

```ts
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = [LedgerLink.postValuations];

// Beneath the ledger: what needs an account, and what keeps a period from closing.
export const ports = Layer.merge(
  PostingNeeds.layer(LedgerLink.needs),
  Layer.unwrap(Effect.map(LedgerLink.poster, (poster) => WaitingPostings.layer([poster]))),
);

console.log(LedgerLink.NAME); // inventory.post-valuations
```

1. **Let it post.** It runs as the system principal `LedgerLink.NAME`, which needs `stock:read`, `account-mapping:read` and `journal:record`.
2. **Map its accounts**, in each company, with [`AccountMappings.set`](../ledger/README.md#which-accounts-modules-post-to-ledgeraccountmappings). `readiness({ module: "inventory" })` says what is still missing.
3. **Start with both at nothing.** It posts what happens from now on. Stock that the company had already is [opening stock](#opening-stock). What was valued here before the link ran needs a journal of its own, recorded with `JournalRecorder`.

Make the stock account a control account, so that nobody posts to it by hand.

## What it posts

One journal for each posting that changed what stock is worth, for the same document, on the day it was posted where the company is. Moves between a company's own locations post nothing.

| What happened | Debit | Credit |
| --- | --- | --- |
| A receipt | `stock` | `goods-received` |
| An issue to a customer | `cost-of-goods-sold` | `stock` |
| Goods that the company [keeps as an asset](../assets/README.md#from-stock) | `capitalised` | `stock` |
| A customer's return | `stock` | `cost-of-goods-sold` |
| A return to a supplier | `goods-received` | `stock` |
| Something lost, or thrown away | `adjustment`, `scrap` | `stock` |
| Something found | `stock` | `adjustment` |
| A landed cost | `stock`, and `variance` for goods that are gone | `landed-cost` |
| A true-up of stock that left before it came in and cost more | `cost-of-goods-sold` | `stock` |
| A revaluation or a new standard cost, upwards | `stock` | `revaluation` |
| Production took something | `work-in-progress` | `stock` |
| Production made something | `stock` | `work-in-progress` |
| A `transfer` to outside the company | `transfer` | `stock` |
| Opening stock | `stock` | `opening` |

Each is a purpose that begins with `inventory.`. At a standard cost, `goods-received` has what was paid, and `variance` the rest. What takes a posting back posts the opposite. `work-in-progress`, `transfer`, `capitalised` and `opening` are optional: only what needs them asks for them.

A rule may depend on the product's `accountCategory`, the warehouse and the kind of document. **Rules for `inventory.stock` may depend only on the category**: stock keeps its account when it moves to another warehouse.

### Dimensions

What goes to one account is one line, or one for each set of `dimensions` that the moves have. Only what was spent has them: `cost-of-goods-sold`, `adjustment`, `scrap` and `variance`. Stock, and every other balance, is not told apart by them.

Goods that an order shipped have those of the order's line, and so does what the customer sends back. These have none, as nobody knows whose they are: a true-up, which is of stock that left before; the variance of a landed cost, which is of goods that are gone; and a revaluation.

### Opening stock

`Stock.open` credits `inventory.opening` with all that the stock is worth, on the day of the move. The opening balances of the old books debit the same account with what those say of stock. It is then at nothing, unless the two don't agree: what is left is the difference to look into. Use an account of its own, which may be one that every module's opening goes to.

### One journal a day

A company with many movements may have one journal of each day instead. A host that offers the choice uses another subscriber, which has the same name, and a job:

```ts
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";

// In place of `postValuations` and `poster`.
export const subscribers = [LedgerLink.postValuationsAsChosen];
export const waiting = Layer.unwrap(
  Effect.map(LedgerLink.posterAsChosen, (poster) => WaitingPostings.layer([poster])),
);

// A company chooses, from tomorrow unless it names a later day.
export const choose = DailyJournals.DailyJournals.use((daily) => daily.choose({ each: "day" }));

// Run it for each company, after midnight where the company is or more often.
export const job = LedgerLink.postDays();

console.log(DailyJournals.DAY); // StockDay
```

`DailyJournals` and the `CollectedPostings` beneath it come from a provider, such as [effect-biz-orm's](../orm/inventory.md#one-journal-a-day). Choosing needs `stock-journals:configure`.

- **Each day is posted one way.** A choice begins on a day that has not begun yet (`inventory.day-has-begun`).
- **A day is posted once it is over**, for the document `StockDay` whose id is the day, on the accounts mapped by then. What arrives after that has another journal of the same day.
- **A day that is not posted keeps its period open**, like an event that waits.
- **A purpose with no account fails the job.** That day and those after it wait until it has one.

## When it cannot post

With no account for a purpose, the journal is not posted, and the event [waits](../ledger/README.md#when-a-posting-does-not-arrive). Nothing goes to an account that nobody chose.

## Whether they agree

`reconcile` compares what the current company's stock is worth at the end of a day with what its stock accounts come to:

```ts
import { BigDecimal, Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";

export const check = Effect.gen(function* () {
  const { difference, differences } = yield* LedgerLink.reconcile({
    asAt: CalendarDate.CalendarDate.make("2026-06-30"),
  });
  // Documents may differ even when the totals agree.
  return { off: BigDecimal.format(difference.amount), by: differences };
});

console.log(Effect.isEffect(check)); // true
```

A day that has one journal is compared as a whole, as its journal names no documents.

They differ while an event or a day waits, when a journal of a closed period was moved to the next, and when another module posted to a stock account. Once another account is mapped for stock, name the old one too, in `accountIds`: what is in it stays there.

It runs as its caller, who needs `stock-valuation:read`, `ledger:read` and, unless it names the accounts, `account-mapping:read`. It reads everything up to the day, so run it as a job where there is a lot.
