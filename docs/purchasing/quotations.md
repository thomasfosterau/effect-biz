# Requests for quotation

A request asks several suppliers what they would charge for the same things, and orders from whoever wins each line.

1. **`create`** drafts it, for lines of approved requisitions, others, or both. It names the suppliers to ask and may have a deadline.
2. **`send`** says that it goes out. The host sends it to the suppliers on `purchasing.rfq.sent`; effect-biz emails nobody.
3. **`quote`** enters what a supplier answered: a price for each line, with freight, a lead time, a smallest quantity and how long it holds. A new quote takes the place of the supplier's last for the same line. One who was not asked is refused (`purchasing.not-invited`).
4. **`compare`** ranks the quotes for each line.
5. **`award`** orders from the winners.

## How quotes are ranked

The best is first:

1. those that still hold, before those that have expired;
2. by what one costs with its share of the freight, in the request's currency at today's rates;
3. by lead time, the shortest first;
4. by whom the product is bought of first, as the [suppliers' terms](../catalogue/suppliers.md) say.

A quote with a smallest quantity is compared at that quantity when it is more than was asked for, so `total` is what would be paid. The ranking is advice: `award` takes whichever quote you name, unless it has expired (`purchasing.quote-expired`).

## Awarding

Lines can go to different suppliers. `award` makes one draft [order](orders.md) for each supplier, currency and destination, at the prices quoted, and closes the request once every line is awarded. It takes `purchase-order:create` too.

With `shouldUpdateTerms`, the prices also become the suppliers' terms in the catalogue, from that day.

Each order commits by itself. When one fails, those before it stay: call again with the same lines, and only the rest are ordered.

`close` ends a request that nobody wins, and frees its lines.

## Events

`purchasing.rfq.created`, `.updated`, `.sent`, `.quoted`, `.awarded`, `.closed`, `.archived` and `.restored`.
