---
"@thomasfosterau/effect-biz": minor
---

Every domain module's event files export `auditTrail`, what each event says of which records, and `AuditTrail.trackedAll` makes such a list. Build the trail with `AuditTrail.subscriber([...PartyEvent.auditTrail, ...TicketEvent.auditTrail])`.
