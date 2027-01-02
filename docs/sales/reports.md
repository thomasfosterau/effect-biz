# Reports of what was ordered (`./sales/SalesReports`)

`SalesReports.bookings` adds up what customers ordered, by day, month, customer, sales representative and product. It is a [report](../core/reports.md): kept up by a subscriber, so asking it doesn't read the orders.

```ts
import { BigDecimal, Effect } from "effect";
import * as Report from "@thomasfosterau/effect-biz/Report";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";

// What each customer ordered in a month, before tax.
export const orderedIn = Effect.fn("orderedIn")(function* (month: Report.Month) {
  const companyId = yield* Tenancy.currentCompany;
  const reports = yield* SalesReports.SalesReports;
  const { items } = yield* reports.bookings({
    companyId,
    dimensions: ["customerId", "currency"],
    measures: ["amount"],
    in: { month: [month], prices: ["tax-exclusive"] },
  });

  return items.map(
    ({ customerId, currency, amount }) => `${customerId}: ${currency} ${BigDecimal.format(amount)}`,
  );
});

console.log(SalesReports.Bookings.name); // sales.bookings
```

## What it has

| Dimension | Is |
| --- | --- |
| `day`, `month` | When the order was confirmed, where the company is: `2027-01-31`, `2027-01` |
| `customerId` | Who ordered it |
| `salesRepId` | Who sold it, if anybody is named |
| `productId`, `variantId` | What was ordered. A line that is only described has neither |
| `kind` | How it is fulfilled: `goods`, `kit`, `dropship` or `service` |
| `unit` | What the quantity counts |
| `currency` | The order's currency. Nothing is converted |
| `prices` | `tax-exclusive` or `tax-inclusive`: whether the amount includes tax |

| Measure    | Is                                           |
| ---------- | -------------------------------------------- |
| `amount`   | What the lines come to, after every discount |
| `quantity` | How much was ordered                         |
| `lines`    | How many lines there are                     |

Some things can't be added up, so `amount` needs `currency` and `prices` among the dimensions, or one value of each in `in`. `quantity` needs `variantId` and `unit` in the same way. `lines` needs nothing.

Where there is no representative or product, the value is `None`, and `"none"` over the web.

**It has each order as it is now**, on the day it was confirmed. When an order is amended or some of it is cancelled, the amounts of that day change, and not those of the day it was changed on. So a past month can change. An order [from another system](orders.md#from-another-system) is under the day it was ordered on there. An order on hold counts, as the customer agreed to it; a draft doesn't. Returns and credits aren't here: this is what was ordered, not what was earned.

It follows a moment behind the orders. What is still to fulfil is in the [order book](orders.md), which has no delay.

## Setting it up

1. **Keep it somewhere.** `@thomasfosterau/effect-biz-orm/sales/SalesReports` has its tables and its store ([guide](../orm/sales.md#the-reports)). Provide `SalesReports.layer` over it.
2. **Keep it up.** Give `SalesReports.projectBookings` to the host's `Dispatcher`.
3. **Let it read.** The subscriber is the system principal `SalesReports.NAME`, which needs `sales-order:read` and `sales-order:list`. Whoever asks for the report needs `sales-report:read`.
4. **Fill it in.** For each company that already has orders, run `SalesReports.rebuildBookings(companyId)` once. Orders may change while it runs. If it stops halfway, run it again.

Run `rebuildBookings` again after a company's time zone changes: what was ordered before is otherwise under the old zone's days.

When customers are merged, `SalesSubscriber.repointMerged` moves their orders to the one that is left, and the report follows. An archived order stays with the customer it had.
