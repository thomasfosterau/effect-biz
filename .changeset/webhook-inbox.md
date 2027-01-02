---
"@thomasfosterau/effect-biz": minor
"@thomasfosterau/effect-biz-stripe": patch
---

Add `WebhookInbox`, which acts once on each event a provider sends by webhook, however often it is delivered: `WebhookInbox.once({ provider, eventId }, effect)` commits a mark with the work, under the current tenant. Its marks have a clean-up of their own, `purge`. `effect-biz-orm/WebhookInbox` stores them, and `Testing.webhookInboxContract` checks any other store. Stripe's webhook guide and example use it.
