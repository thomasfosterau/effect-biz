# `@thomasfosterau/effect-biz/service`

Support tickets: a request for help, the conversation about it, who may see it, the queues that share tickets between teams, and how soon staff are to answer. Guide: [`docs/service/`](../../../../docs/service/).

## Boundary

Imports only core, the party module, effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). An article is a reference (`ArticleRef`) to a page some CMS holds: no CMS is imported. So is a record (`RecordRef`), to an order or whatever else a ticket is about: no module that holds one is imported. It keeps nothing: a provider does, over each service's `make` (`packages/orm/src/service` is one), and shares the rules in `./ProviderInternal`. Sending email, proving that a guest has an address, and showing an article are the host's.

## Invariants

- **Two services.** `Tickets` is for staff and the host and shows everything; `CustomerTickets` is what a customer's request may reach, and returns its own narrower views. A new field of `Ticket` reaches a customer only by being added to those views.
- **An internal note never leaves through `CustomerTickets`**, in a message, a link or an event's text.
- **Staff and customers have separate API groups.** `CustomerGroup` and `CustomerRpcs` are built from `CustomerTickets`' views only, so no schema of theirs can carry a note. A command added to a service is added to both `./HttpApi` and `./Rpc`, which stay out of the root.
- **A ticket a customer may not see is `NotFound`**, exactly as one that does not exist. `find` gives the provider the same policies as `visibleTo`, to apply inside the query, never to a page already read.
- **`openAsGuest` never looks at the parties**, so its answer, its event and its work are the same for any address. A matching address is only ever a suggestion to staff (`suggestRequesters`); only `linkRequester` or `linkVerifiedGuest` gives access.
- **The timeline shows no message**: a provider's source makes entries of a ticket's opening and its `milestones` alone. `lastMilestoneAt` is the time of the last of them, or of the opening, which its paging relies on.
- **Nothing of queues reaches a customer**: not their views, a guest's receipt, or an event beyond an id.
- **A ticket carries its clocks** (`clocks`, with the hours they run by, and `dueAt` and `alertAt`, which follow from them). Only `internal/clocks.ts` changes them, inside the ticket's own commands. A change of the targets or the hours reaches an open ticket only by `TicketTargets.applyToOpen`.
- **A time that is near, or was missed, is recorded once**: what was announced is on the clock, and the next transition notes a miss that the job has not seen.
- **Nothing of targets reaches a customer**, as for queues.
- **Only the requester rates a ticket**, and only while it is `resolved`: the `Rate` command checks both, whatever the policies allow. `rateAsRequester` takes the host's word for who it was. The comment is personal data, in no event or report.
- **A record reaches a customer only through `TicketRecords.Visible`**, which shows none unless the host gives it checks. A provider returns every record of a ticket, and `CustomerTickets.make` leaves out the rest, in whatever returns a ticket.
- **A canned response is never sent with a placeholder in it**: `CannedResponse.fillIn` fails for what has no value, and a body with an unknown one cannot be written.
- **What routes a ticket is pure** (`RoutingRules.queueFor`, `Turns.next` in `./ProviderInternal`); a provider reads the facts, and keeps whose turn it is. A rule never moves a ticket that is in a queue.
- **An event carries ids**, never a subject, a message, a name or an address.
- **A ticket names no merged party**: a command that stores a party id stores its survivor's, and the `Repoint` command moves those stored before the merge. A new party field on `Ticket` joins it.
- **A message never changes.**
- **`make` authorises, then the provider acts.** A ticket is opened on `Ticket::"*"`, as its id is the provider's to give.
- **What a ticket's own commands decide is in `internal/commands.ts`**, whoever keeps the ticket.
- **A file is seen by whoever sees its message.** Core's `Attachments` authorises nothing: a provider returns a file's bytes only once it is found on one of the ticket's messages the caller may see. Any other file is `NotFound`.
- **A file comes with its message**, within `TicketAttachment.Rules`, checked before anything is stored; it is attached after everything else that may refuse the command.

## Terms

- **Requester** — who asked: a party, or a guest known only by the address they gave.
- **Organisation** — the party the request was made for, when it is not only the requester's own.
- **Queue** — a team's share of a company's tickets. **Routing** puts a new ticket in one; **assignment** is who in it gets the ticket.
- **Target** — how long staff have to answer a ticket first, and to resolve it, in working time. Its **clock** runs while the ticket is `open`.
- **Canned response** — an answer staff give often. Filled in for a ticket it is a **draft**, which they send as a reply.
- **Internal note** — a message only staff see.
- **Receipt** — what a guest's form gets back: the ticket's id and number.
