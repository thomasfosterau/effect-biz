# Replenishment

Inventory or a plan knows what is needed. This module works out what to order for it: of whom, how much and by when. Staff then accept or dismiss each suggestion.

## Suggestions

`suggest` takes what a **run** found to be needed: a variant, a warehouse, a quantity, and the day, if there is one. A suggestion proposes:

- the supplier with the best offer, on the [terms](../catalogue/suppliers.md) there are today;
- a quantity of at least what is needed and of their minimum, in their multiples;
- `orderBy`, the last day to order for it to be there in time, and `isLate` when it can't be.

`proposed` is `None` when no supplier has a price, or the product is not to be bought.

Each need of a variant in a warehouse counts once for a run, so running it twice does no harm. A later run takes the place of a suggestion that is still open. What was accepted or dismissed stays.

## Accepting

`suggestions` gives the open ones together by supplier and warehouse. `accept` makes them, at today's terms:

- draft [orders](orders.md), one for each supplier, currency and warehouse; or
- with `as: "requisition"`, one [requisition](requisitions.md), for staff who may not order by themselves, or for what nobody has a price for.

Each order commits by itself. When one fails, those before it stay: call again with the same ids to go on with the rest.

## Running it on a schedule

`ReplenishmentWorkflow.Replenish` asks the host's `ReplenishmentNeeds` what is needed, and suggests what to order. The same `run` of a company is one execution, however often it is started, and it goes on after a restart.

The provider runs it: `ReplenishmentRunner.layer` of `@thomasfosterau/effect-biz-orm` ([example](../orm/purchasing.md#planning-runs)).

Start it from an event of your scheduler with `WorkflowSubscriber.start`, naming the run after the day. To suggest as soon as something runs low, make a subscriber with `PurchasingSubscriber.recordNeeds` instead.

[Planning](../manufacturing/planning.md#what-is-to-be-bought) of manufacturing suggests what its plans are to buy, with the source `planning`.

## Events

`purchasing.suggestion.created`, `.updated`, `.accepted` and `.dismissed`.
