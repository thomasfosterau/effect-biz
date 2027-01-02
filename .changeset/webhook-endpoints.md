---
"@thomasfosterau/effect-biz": minor
---

Add the `webhooks` module: the endpoints that a tenant registers to be told of its events, each with its event types and a signing secret that can be replaced with an overlap. `webhooks/Destination` refuses URLs that are not on the public internet over HTTPS, unless the host allows more. Nothing sends to the endpoints yet.
