---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-payments-stripe": minor
---

Type the currencies passed to payments, and convert between the exact `Money` and the payments one.

- **`Payments.Money.Currency` is a branded lower-case currency code**, required by `Price.CreateParams`, `PaymentIntent.CreateParams`, `Payments.Money.make` and the `Payments.Money.Money` schema: write `Money.Currency.make("usd")` for `"usd"`. The entities a provider returns keep a plain string.
- `Payments.Money.fromMoney(money, minorUnits)` and `toMoney(payment, minorUnits)` return a `Result` and never round. They fail with `core.money-scale`, `core.money-range` or `core.invalid-currency`.
- `StripePayments.minorUnits` is Stripe's own fraction digits per currency, for those two functions: it differs from ISO 4217 for `ISK`, `UGX` and `MGA`.
