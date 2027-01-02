---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-stripe": minor
---

Every payments module with a `list` has a `stream`, which takes the same params and follows the pages: `Customer.stream({ limit: 100 })`.

Counters for a host to export: `effect_biz_event_deliveries` by subscriber and outcome, `effect_biz_unit_of_work_conflicts` by reason, `effect_biz_unit_of_work_exhausted`, and `effect_biz_payments_calls` by provider, capability and outcome.

`StripeHttpConfig.timeout` takes a duration such as `"30 seconds"`; a number is still milliseconds. `IdempotencyKey.generate` draws from the `SecureRandom` in the context, where there is one.
