---
"@thomasfosterau/effect-biz": minor
---

Support tickets take files. Every command that writes a message takes `attachments`, within what `./service/TicketAttachment`'s `Rules` let a guest, a customer or staff send; `messages` lists them, and `attachment` returns one to whoever may see its message. Both are on `./service/HttpApi` and `./service/Rpc`. Both services need core's `Attachments`, and `replyAsRequester`, `addInternalNote` and a customer's `reply` take `{ body, attachments? }` in place of the text alone. In `@thomasfosterau/effect-biz-orm`, `./service/TicketSubscriber`'s `attachmentTrail` puts the files in their ticket's audit trail.

`./Attachments` gains `downloadHeaders`, to serve a file safely, and `listMany`. An `./AuditTrail` `Tracked` event's `touches` may be an effect, and an event may be given more than once.
