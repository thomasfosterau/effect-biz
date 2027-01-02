---
"@thomasfosterau/effect-biz": minor
---

Add `WebhookSignature`, which signs webhooks and checks their signatures as Standard Webhooks has it: `sign`, `verify` and `generateSecret`. The first two take several secrets, so that one can be replaced without losing a webhook.
