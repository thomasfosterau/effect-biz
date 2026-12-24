# Replenishment

A rule says when a warehouse has too little of a variant, and what to do about it. Each variant has at most one in a warehouse.

| Policy | When it signals | How much it asks for |
| --- | --- | --- |
| `MinMax` | When what is projected goes below `min` | As much as brings it to `max` |
| `ReorderPoint` | When what is projected goes to `point` or below | `quantity`, as many times as it takes to be above `point` |

What is [projected](stock.md#what-there-is) is what is there and to come, less what is promised. `safetyStock` is taken off it first. `seasons` have a policy of their own between two days of the year.

`InventorySubscriber.evaluateRules` looks each time something changes. A rule that finds too little opens a **signal** and records `inventory.replenishment.needed`, once. It closes with `inventory.replenishment.satisfied` when there is enough, or enough on its way.

`route` says who acts on it: `buy`, or `make`. With purchasing beside it, `PurchasingLink.requestPurchases` [suggests what to buy](links.md#purchasing).

A season that starts changes nothing by itself, so run `ReplenishmentRules.evaluate` for each company every day.

## Events

`inventory.replenishment.needed` and `.satisfied`, and `inventory.replenishment-rule.*` for the rules themselves.
