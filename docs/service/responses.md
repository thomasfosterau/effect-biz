# Canned responses

A canned response is an answer that staff give often, such as how to reset a password, with places for what differs from [ticket](tickets.md) to ticket. Filled in for a ticket it is a draft: staff change what they like and send it as any other reply.

## Example

```ts
import { Effect, Option } from "effect";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";

const guide = new Ticket.ArticleRef({
  source: "pulpit",
  type: "help-article",
  id: "reset-password",
  locale: Option.none(),
});

// Once, by whoever looks after the answers.
export const write = CannedResponses.CannedResponses.use((responses) =>
  responses.create({
    name: "Reset a password",
    body: "Hi {{requesterName}},\n\nPlease choose Forgot password on the sign-in page.",
    articles: [guide],
  }),
);

// And then for each ticket that asks it.
export const answer = Effect.fn("answer")(function* (ticketId: Ticket.TicketId) {
  const responses = yield* CannedResponses.CannedResponses;
  const tickets = yield* Tickets.Tickets;
  const { id } = yield* write;
  const { body, articles } = yield* responses.draft(id, { ticketId });
  return yield* tickets.reply(ticketId, { body: `${body}\n\nAna`, articles });
});

console.log(typeof answer); // function
```

## What one holds (`./CannedResponse`)

- **A name**, which `find` searches.
- **A body**, with any of two placeholders: `{{ticketNumber}}`, and `{{requesterName}}`, the name that the party has or the guest gave. A body with any other, or with one that is not closed, is a `ValidationError` when it is written.
- **Articles** to send with it, which join the ticket when the reply is sent.
- **The [queues](queues.md) it is for**, or none for all of them. `find({ queue })` gives those for a queue and those for every one. A queue that is archived later stays named, and takes none of the responses with it.

Each belongs to one company, and fills in only that company's tickets.

## Filling one in

`draft` sends nothing and stores nothing. **A placeholder that there is nothing for is reported, never sent**: a guest who gave no name makes `draft` fail with a `ValidationError` whose issue is at `requesterName`. Ask whoever is answering, and give what they say:

```ts
import type * as CannedResponse from "@thomasfosterau/effect-biz/service/CannedResponse";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";

export const toGuest = (id: CannedResponse.CannedResponseId, ticketId: Ticket.TicketId) =>
  CannedResponses.CannedResponses.use((responses) =>
    responses.draft(id, { ticketId, requesterName: "there" }),
  );

console.log(typeof toGuest); // function
```

`CannedResponse.fillIn` is the same by itself, a pure function, for a preview. What is filled in is text as it stands, so a screen that shows a reply as HTML escapes it as it does any other.

## Who may do it

`canned-response:create`, `:read`, `:list`, `:update`, `:archive` and `:restore`, from `CannedResponses.actions`, which the host adds to its model. `draft` asks for `canned-response:read`, and for `ticket:read` on the ticket; the draft says the requester's name to whoever may read the ticket, whatever they may read of parties.

## Events and APIs

`service.canned-response.created`, `.updated`, `.archived` and `.restored` carry the response's id and its company's.

`HttpApi.ResponseGroup` serves `/canned-responses`, with the draft at `POST /canned-responses/{id}/draft`, and `Rpc.ResponseRpcs` the same with the prefix `canned-responses.`.
