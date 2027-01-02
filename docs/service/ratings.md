# Ratings

Once a [ticket](tickets.md) is resolved, whoever asked can say how good the help was: a score from 1, the worst, to 5, and a comment if they like.

## Example

```ts
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";

// As the signed-in customer.
export const rate = (id: Ticket.TicketId) =>
  CustomerTickets.CustomerTickets.use((tickets) =>
    tickets.rate(id, { score: 5, comment: "Sorted in ten minutes." }),
  );

console.log(typeof rate); // function
```

## Who rates a ticket, and when

**Only its requester.** A manager who sees the tickets of their organisation sees the rating and gives none. `TicketAccess.policies` say so (`ticket:customer-rate`), and the command checks it again, whatever a host's own policies allow (`service.not-the-requester`).

**Only while it is `resolved`.** Until the ticket is closed they may change it; what they give replaces what they gave, and a comment left out is taken off. An open or closed ticket is an `InvalidTransition`. A rating stays when the ticket is opened again, and can be given anew once it is resolved.

**A guest rates through the host.** Send them a link that only they have, signed and with an end, and call `Tickets.rateAsRequester` from the page behind it. The host vouches that it was them, so grant `ticket:rate-as-requester` to that page's system principal alone: not to staff, who would be rating themselves, and not to a page that takes any ticket's id.

## Where it shows

`rating` is on the ticket for staff and for the customers who may see it. The comment is personal data: it is in no event and no log, and `service.ticket.rated` carries the ticket's id and the score.

## The report

`TicketReports.ratings` ([reports](../core/reports.md)) counts ratings by `day`, `month`, `score` and `queue`. Its measures are `ratings`, how many there are, and `total`, what their scores add up to, so that the average is `total` over `ratings`, of any period:

```ts
import { Effect } from "effect";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";

// How each queue was rated, month by month.
export const byQueue = Effect.gen(function* () {
  const companyId = yield* Tenancy.currentCompany;
  const reports = yield* TicketReports.TicketReports;
  const { items } = yield* reports.ratings({
    companyId,
    dimensions: ["month", "queue"],
    measures: ["ratings", "total"],
  });
  return items;
});

console.log(TicketReports.Ratings.name); // service.ratings
```

The day is the one the rating was last given, where the company is, and the queue the one the ticket is in now (`"none"` for one in no queue). Comments are not in it.

It is set up with [the report of targets](targets.md#the-report): give `TicketReports.projectRatings` to the host's dispatcher too. `TicketReports.rebuildRatings(companyId)` writes it again.

## APIs

`POST /customer-tickets/{id}/rate`, `POST /tickets/{id}/rate-as-requester` and `POST /tickets/ratings` for the report; over RPC, `customer-tickets.ticket.rate`, `tickets.ticket.rate-as-requester` and `ticket-reports.ratings.query`.
