# `@thomasfosterau/effect-biz/service`

Support tickets: a request for help, the conversation about it, and who may see it. Guide: [`docs/service/`](../../../../docs/service/).

## Boundary

Imports only core, the party module, the SQL module (from `./Sql` alone), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). An article is a reference (`ArticleRef`) to a page some CMS holds: no CMS is imported. Sending email, proving that a guest has an address, and showing an article are the host's.

## Invariants

- **Two services.** `Tickets` is for staff and the host and shows everything; `CustomerTickets` is what a customer's request may reach, and returns its own narrower views. A new field of `Ticket` reaches a customer only by being added to those views.
- **An internal note never leaves through `CustomerTickets`**, in a message, a link or an event's text.
- **Staff and customers have separate API groups.** `CustomerGroup` and `CustomerRpcs` are built from `CustomerTickets`' views only, so no schema of theirs can carry a note. A command added to a service is added to both `./HttpApi` and `./Rpc`, which stay out of the root.
- **A ticket a customer may not see is `NotFound`**, exactly as one that does not exist. `find` applies the same policies inside the query, never to a page already read.
- **`openAsGuest` never looks at the parties**, so its answer, its event and its work are the same for any address. A matching address is only ever a suggestion to staff (`suggestRequesters`); only `linkRequester` or `linkVerifiedGuest` gives access.
- **The timeline shows no message**: `TicketTimeline.source` makes entries of a ticket's opening and its `milestones` alone. `lastMilestoneAt` is the time of the last of them, or of the opening, which its paging relies on.
- **An event carries ids**, never a subject, a message, a name or an address.
- **A ticket names no merged party**: a command that stores a party id stores its survivor's (`PartyRepository.survivorOf`), and `TicketSubscriber.repointMerged` moves those stored before the merge. A new party field on `Ticket` joins `Repoint`.
- **A message never changes**: `MessageRepository` has no update.
- **A ticket's own commands are in `internal/commands.ts`**; what both services do to one is in `internal/desk.ts`.
- **A file is seen by whoever sees its message.** Core's `Attachments` authorises nothing: only `download` in `internal/desk.ts` returns a file's bytes, after the ticket is authorised and the file found on one of its messages the caller may see. Any other file is `NotFound`.
- **A file comes with its message**, within `TicketAttachment.Rules`, checked before anything is stored; it is attached after everything else that may refuse the command.
- **`TicketRepository.matches` defines `find`**, `visibleTo` included: another store must agree with it, `./Sql` included: a condition added to `TicketQuery` is added to both, and to the cases of `packages/core/tests/service/repositorySuite.ts`.
- **The tables change only by a new migration** in `./Sql`'s `module`, never by an edit to one that has been released.

## Terms

- **Requester** — who asked: a party, or a guest known only by the address they gave.
- **Organisation** — the party the request was made for, when it is not only the requester's own.
- **Internal note** — a message only staff see.
- **Receipt** — what a guest's form gets back: the ticket's id and number.
