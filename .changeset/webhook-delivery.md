---
"@thomasfosterau/effect-biz": minor
---

Send webhooks to the endpoints of the `webhooks` module. `webhooks/WebhookRoute` is a subscriber that starts a delivery of each event to each endpoint that wants it, and `webhooks/WebhookSender` sends them over an `HttpClient`, signed as Standard Webhooks has it, with ten attempts over about three days. `webhooks/WebhookDeliveries` is the log of every attempt, and replays a delivery. An endpoint that gets nothing through, or answers 410, is turned off with an event.
