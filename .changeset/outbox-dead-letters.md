---
"@thomasfosterau/effect-biz": minor
---

Add to the `Outbox` port what an operator does about events that were not handled (#305): `undelivered` lists the current tenant's that wait or were given up on, `redeliver` sends a dead one again, `discard` settles it so that a purge can delete its event, and `forget` drops the deliveries of a subscriber that is no longer run. `DeliveryStatus` gains `"discarded"`, and `Testing.eventsContract` a case for them. An implementation of `Outbox` needs the four new operations.
