---
"@thomasfosterau/effect-biz": minor
---

Support tickets have response targets. `./service/TicketTargets` keeps how soon a company's staff are to answer a ticket and to resolve it, by its priority and the customer's group, in the business hours of a time zone less its public holidays; each ticket carries when it is due (`dueAt`, to sort and filter by); `announceDue`, for a job that the host runs, records `service.ticket.target-near` and `.target-missed` once each and can move a ticket that was missed to another queue. `./service/TicketReports` counts the targets that were met and missed. Providers of `Tickets` store the three new fields of a ticket, and implement the new services.

`Query` filters and sorts by a field that an entity may have no value for: those without one come first.
