---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-payments-stripe": minor
---

Tighten the SDK-based webhook verifier (`Webhook.constructEvent` / `constructEventAsync`) to match `Webhook.verify`.

- A `NaN`, infinite or negative `tolerance` is refused; before, each one turned the timestamp check off. To skip the check, pass `"unchecked"`. `0` now means "the same second", as it does for `verify`, not the 300 s default, and a future-dated timestamp is refused.
- The signing secret is a `Redacted`, here and in `generateTestHeaderString` / `generateTestHeaderStringAsync`.
- A refusal's `message` is one of the exported constants, never the SDK's own text. `SDK_REFUSED_MESSAGE` is new.
- `SignatureVerificationError` has no `payload` field: it held the whole unverified request body.
- The unused `WebhookConfig` is gone.

`Webhook.verify` computes its signature through `effect/crypto`; what it accepts is unchanged. Its docs now say that a valid delivery can arrive more than once, and show how to act on each event id once.
