---
"@thomasfosterau/effect-biz-stripe": minor
---

Move Distilled (`@distilled.cloud/stripe` and `-core`) from `1.0.0-rc.20` to `1.0.0-rc.25`. `DISTILLED_API_VERSION`, the `Stripe-Version` every request pins unless configured, moves from `2026-10-28.endive` to `2026-12-16.endive`, and the optional `stripe` peer moves to `^23.4.0`.

**Breaking:** a resource module now returns the members Distilled marks sensitive, such as a `client_secret`, as `Redacted`. Read one with `Redacted.value(intent.client_secret)`. `StripeHttp.call` succeeds with `unknown` rather than `Schema.Json`, because those members are not JSON. The neutral capabilities are unchanged.

Eight new resource modules wrap operations Distilled adds: `Terminal.DeployPlan`, `Terminal.DeviceAsset`, `Terminal.DeviceAssetVersion`, `Terminal.DeviceDeployGroup`, `V2.Core.ClaimableSandbox`, `V2.Signals.AccountActivity`, `V2.Signals.AccountEvaluation` and `V2.Signals.AccountSignal`, each on its own subpath and re-exported from the root.
