---
"@thomasfosterau/effect-biz": minor
---

Money never rounds with an unnamed policy, and sorts by currency.

- **`Money.round(money, policy)` and `Money.allocate(money, ratios, policy)` now require the `RoundingPolicy`.** The former default is `Money.halfEven(currency)`: the currency's minor units, half-even. `allocate` rounds its total with the policy, so a company's own rounding basis reaches it, and fails with `core.money-scale` when the policy is finer than the currency's minor unit.
- **`Money.Order` orders by currency code, then by value**, so it no longer ranks `1 USD` and `1 AUD` as equal. The order within one currency is unchanged.
- `Currency.minorUnits("UYI")` is 0, as in ISO 4217 (it was 2), and the lookup is faster.
