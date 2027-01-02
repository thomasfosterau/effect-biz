---
"@thomasfosterau/effect-biz": minor
---

Add the wire format of domain events outside the process, and a handler for those that arrive (part of #121). `./CloudEvent` turns an event's envelope into a CloudEvents 1.0 event in JSON and back. `./EventConsumer` handles each event that a queue or a webhook delivers once, and refuses another tenant's unless it is told to believe the sender.
