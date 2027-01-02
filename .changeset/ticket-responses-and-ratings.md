---
"@thomasfosterau/effect-biz": minor
---

Staff share canned responses: `./service/CannedResponses` keeps them, with articles and the queues they are for, and `draft` fills in the ticket's number and the requester's name, or says which there is nothing for. The requester of a resolved ticket rates the help, from 1 to 5 with a comment, until the ticket is closed: `CustomerTickets.rate`, and `Tickets.rateAsRequester` for a guest whom the host vouches for. It records `service.ticket.rated`, and `TicketReports.ratings` counts ratings by period and queue. Providers of `Tickets` store the ticket's `rating` and implement the new services; those of `TicketReportStore` keep `ratings` too.
