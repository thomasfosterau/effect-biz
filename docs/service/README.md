# Support tickets

Support tickets for effect-biz: a customer or a guest asks for help, staff answer, and each ticket keeps the conversation, the articles sent and who may see it. [Queues](queues.md) share the tickets between teams. [Targets](targets.md) say how soon staff are to answer each and to resolve it. [Canned responses](responses.md) are the answers they share, and [ratings](ratings.md) what customers thought of the help. A ticket can [name the order](records.md) that it is about, and a return can start from it.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";

export const answer = Effect.gen(function* () {
  const tickets = yield* Tickets.Tickets;
  // A contact form's request, from somebody with no account.
  const { ticketId, number } = yield* tickets.openAsGuest({
    subject: "Cannot sign in",
    message: "It says my password is wrong.",
    email: "sam@example.com",
  });
  yield* tickets.addInternalNote(ticketId, { body: "Third one today." });
  yield* tickets.reply(ticketId, { body: "Please try resetting it." });
  yield* tickets.setStatus(ticketId, "resolved");
  yield* tickets.replyAsRequester(ticketId, { body: "It still fails." }); // opens it again
  const { status } = yield* tickets.get(ticketId);
  return [number, status];
});

console.log(Effect.isEffect(answer)); // true
```

It says nothing of who keeps the tickets. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/service.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

The [guide](tickets.md) has the customer's side: signed-in customers who see only their own tickets. [Queues and routing](queues.md) is about sharing the work out, and [response targets](targets.md) about answering in time.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./service/Tickets` | The `Tickets` service, for staff and the host: `open`, `openAsGuest`, `update`, `reply`, `rateAsRequester`, `addInternalNote`, `assign`, `moveToQueue`, `setStatus`, `linkArticle`, `linkRecord`, `linkRequester` and the reads (`attachment` for a file), each authorised, validated and recorded; `make`, over a provider. |
| `./service/CustomerTickets` | The `CustomerTickets` service, for a signed-in customer: `open`, `get`, `find`, `messages`, `attachment`, `reply` and `rate`, showing only what they may see; `make`, over a provider. |
| `./service/Ticket` | The `Ticket` and `TicketMessage` entities, what they hold, the commands' inputs and `TicketQuery`. |
| `./service/Queues` | The `Queues` service: the teams that a company's tickets are shared between. |
| `./service/Queue` | The `Queue` entity and the commands' inputs. |
| `./service/TicketRouting` | The `TicketRouting` service: which queue a company's new tickets go to. |
| `./service/RoutingRules` | The rules, and `queueFor`, which decides by them. |
| `./service/TicketTargets` | The `TicketTargets` service: how soon a company's tickets are to be answered and resolved, and `announceDue`, for a job. |
| `./service/ResponseTargets`, `./service/BusinessHours` | The targets and `targetFor`, which decides by them; the hours they are counted in, and the arithmetic of time over them. |
| `./service/ResponseClock` | A ticket's clocks: when its answer and its resolution are due. |
| `./service/TicketReports` | The `TicketReports` service: how many targets were met, and how customers rated the help. |
| `./service/CannedResponses` | The `CannedResponses` service: the answers that a company's staff share, and each filled in for a ticket. |
| `./service/CannedResponse` | The `CannedResponse` entity, its placeholders, and `fillIn`, which fills them in. |
| `./service/TicketAccess` | The `ticket:*` action catalogue and the ready-made customer policies. |
| `./service/TicketRecords` | Which of the records on a ticket, such as orders, its customer sees: none until the host says. |
| `./service/TicketAttachment` | The files sent with messages, and the `Rules` on what a guest, a customer and staff may send. |
| `./service/TicketEvent`, `./service/QueueEvent`, `./service/TicketRoutingEvent`, `./service/TicketTargetsEvent`, `./service/CannedResponseEvent` | The domain events the commands record. |
| `./service/HttpApi` | The services over JSON:API, as a staff group, a customer group, and groups for queues, canned responses, targets and reports. Needs `@thomasfosterau/effect-jsonapi`. |
| `./service/Rpc` | The services over `effect/rpc`, in the same groups. |
