# Support tickets

A ticket is a request for help and the conversation about it. A signed-in customer opens one as themselves, a guest through a form, or staff on somebody's behalf. See also [parties](../party/parties.md), [authorisation](../core/authorization.md) and [extension fields](../core/extensions.md).

## What a ticket holds (`./Ticket`)

- **A number** the customer can quote, from the company's own sequence.
- **A requester**: a party, or a guest with an email address and perhaps a name. A guest's ticket linked to a party later keeps both.
- **An organisation**, when it was asked for one.
- **A subject**, a **category** (the host's own), a **priority**, the **channel** it came by and, when it was given, the **language** it is in.
- **A status**: `open`, `waiting-on-customer`, `resolved` or `closed`.
- **A queue**: the [team](queues.md) it is with.
- **A rating**: what its requester [thought of the help](ratings.md).
- **An assignee**: a staff account.
- **Articles**: references to help pages in the host's CMS, each `viewed-before` the ticket was opened or `sent-by-agent`.
- **Records**: the orders, returns and other [records](records.md) that it is about, and those started from it.
- **Extensions**, the host's own.

Its messages are stored beside it. Each is written by a customer or by staff, is for the customer too or is an internal note, may come with [files](#files), and never changes.

## Numbering

A company needs a sequence for `Ticket.DOCUMENT_TYPE` before its first ticket, defined with core's [`NumberSequence.define`](../core/numbering.md). Tickets need no gap-free numbers, so `mode: "gaps-allowed"` keeps tickets opened at the same moment from waiting on each other.

## A help centre

`Tickets` is for staff and for the host itself: it shows internal notes, and its actions are granted to staff. `CustomerTickets` is what a customer's request reaches. It acts as the person their account is linked to, and what it returns has no field for a note, an assignee or a priority.

```ts
import { Effect, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";

const ana = Auth.Entity.ref("User", "ana"); // on the staff
const sam = Auth.Entity.ref("User", "sam"); // a customer

// Runs an effect as a signed-in account.
const as =
  (account: Auth.Entity.EntityRef) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(Authorization.withActor(), Auth.Authorizer.CurrentPrincipal.provide(account));

export const portal = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const tickets = yield* Tickets.Tickets;
  const customers = yield* CustomerTickets.CustomerTickets;

  // Once, when Sam's account is made: whose it is.
  const { id: partyId } = yield* parties.create({
    details: new Party.Person({
      givenName: "Sam",
      familyName: Option.none(),
      preferredName: Option.none(),
    }),
  });
  yield* parties.linkAccount(partyId, sam);

  const ticket = yield* customers
    .open({ subject: "Cannot sign in", message: "It says my password is wrong." })
    .pipe(as(sam));
  yield* tickets.addInternalNote(ticket.id, { body: "Third one today." });
  yield* tickets.reply(ticket.id, { body: "Please try resetting it." });

  const seen = yield* customers.messages(ticket.id).pipe(as(sam));
  yield* parties.unlinkAccount(partyId, sam);
  const after = yield* Effect.flip(customers.get(ticket.id)).pipe(as(sam));
  return [seen.items.map(({ by }) => by), after._tag];
}).pipe(as(ana));

console.log(Effect.isEffect(portal)); // true
```

[The storage guide](../orm/service.md#a-help-centre) runs it, with the policies that let each of them do so. It answers `[["customer", "staff"], "NotFound"]`.

## Who sees a ticket (`./TicketAccess`)

`TicketAccess.policies` are ready-made rules for customers:

| Customer                                              | Sees it | Answers and rates it |
| ----------------------------------------------------- | ------- | -------------------- |
| The person who asked                                  | yes     | yes                  |
| A contact of its organisation whose role is `manager` | yes     | no                   |
| Any other contact of its organisation                 | no      | no                   |
| Anybody else, or an account linked to nobody          | no      | no                   |

They read the party module's links and relationships for every request, so removing either ends the access at once. A ticket a customer may not see is `NotFound`, as though it did not exist, and `find` leaves it out within the query, so no page is short and no cursor gives it away.

To change the rules, write effect-auth policies over the `customer-` actions. They may read a ticket's `requester`, `organisation`, `assignee`, `queue`, `status`, `channel` and `priority`, and an account's `party`, `contactOf` and `managerOf`. Give the same list to the `Authorizer` and, as `policies`, to whoever provides `CustomerTickets` ([the database package](../orm/service.md#who-may-see-a-ticket) takes it in its layer), which turns it into the filter of a customer's list: policies in only one of them make the list and a single read disagree. A rule for `ticket:customer-read` cannot read the `assignee` or the `queue`, which that filter does not support.

| Action | Asked by |
| --- | --- |
| `ticket:open`, `ticket:open-as-guest` | `open`, `openAsGuest` |
| `ticket:update` | `update` |
| `ticket:read` | `get`, `messages`, `attachment`, `suggestRequesters` |
| `ticket:list` | `find` |
| `ticket:reply`, `ticket:reply-as-requester`, `ticket:note` | `reply`, `replyAsRequester`, `addInternalNote` |
| `ticket:rate-as-requester` | `rateAsRequester` ([ratings](ratings.md)) |
| `ticket:assign`, `ticket:move-to-queue` | `assign` and `unassign`, `moveToQueue` |
| `ticket:set-status`, `ticket:link-article` | `setStatus`, `linkArticle` |
| `ticket:link-record` | `linkRecord`, `unlinkRecord` ([records](records.md)) |
| `ticket:link-requester`, `ticket:link-verified-guest` | `linkRequester`, `linkVerifiedGuest` |
| `ticket:customer-open`, `ticket:customer-read`, `ticket:customer-reply`, `ticket:customer-rate` | `CustomerTickets` |

`ticket:list`, `ticket:link-verified-guest` and the three that open a ticket (`ticket:open`, `ticket:open-as-guest`, `ticket:customer-open`) are on `Ticket::"*"`; the rest are on the ticket. `ticket:list` grants every ticket of the tenant.

## Guests

`openAsGuest` takes a form's subject, message and email address, and returns a receipt: the ticket's id and number. Call it as a system principal of the host (`Auth.System.provide("contact-form")`) with a policy for `ticket:open-as-guest`. It never looks for a party with that address, so nothing about its answer tells a stranger whether you know the person.

**An address somebody typed proves nothing.** It gives no access to a ticket, old or new. A ticket joins a customer's own in one of two ways:

- **Staff link it.** `suggestRequesters` lists the parties with that address, and `linkRequester` links the one staff choose. A wrong choice can be linked again.
- **The host has verified the address**, by a link it emailed or a sign-in. `linkVerifiedGuest(email, partyId)` links every unlinked ticket from that address. Never call it with an address that has not been verified.

A guest's own reply, such as an answer to an email, is `replyAsRequester`: the host decides that it came from them.

The form is open to anybody, so limiting its rate and refusing robots are the host's to do. A receipt is no key to the ticket either.

## Moving it on

- A staff reply sets an open ticket to `waiting-on-customer`; a customer's reply opens it again, even once resolved.
- `setStatus` resolves a ticket, closes a resolved one and reopens either. A step a ticket may not take is `InvalidTransition`.
- `update` corrects the subject, sets the category, the priority, the language and the extensions, at any status.
- A closed ticket takes no reply from either side until it is reopened, but still takes an internal note.
- Each command except `addInternalNote` takes the version the caller loaded as an optional last argument, and fails with `ConcurrencyConflict` if the ticket has changed. One that would change nothing writes and records nothing.

## On a party's timeline

Give the provider's `TimelineSource` (`TicketTimeline.source`, where [the database package](../orm/service.md#on-a-partys-timeline) keeps the tickets) to the CRM module's [timeline](../crm/activities.md) and the timelines of a ticket's requester and organisation say when it was opened, resolved, closed and reopened. Each entry has the ticket's number and subject and opens the ticket. No message is an entry, so an internal note never is. Whoever may read the timeline sees the entries, whatever the policies on tickets say.

Tickets keep these times as `milestones`.

## Files

Every command that writes a message takes `attachments`: `open`, `openAsGuest`, `reply`, `replyAsRequester` and `addInternalNote`, and a customer's `open` and `reply`. A file is sent with its message or not at all, so a guest, who cannot come back to the ticket, sends theirs with the form.

`messages` gives each message with its files' ids, names, media types and sizes. `attachment(ticketId, attachmentId)` gives one file's bytes. **A file is seen by whoever sees its message**: a customer gets `NotFound` for one on an internal note, on somebody else's ticket, or on another ticket than the one they name.

Core's [`Attachments`](../core/records.md#attachments) stores the files over your own `BlobStore`. Read there what is left to the host, a scan for malware above all.

What a sender may give is `TicketAttachment.Rules`, for one message:

| Sender | Commands | Files | Together | Types |
| --- | --- | --- | --- | --- |
| Guest | `openAsGuest` | 3 | 5 MiB | PNG, JPEG, GIF, WebP and PDF |
| Customer | all of `CustomerTickets`, and `replyAsRequester` | 5 | 10 MiB | those, HEIC, text, CSV, Word and Excel |
| Staff | the rest of `Tickets` | 10 | 20 MiB | the same as a customer |

Provide other rules to the ticket services' layer to change them; `maxFiles: 0` takes no files from that sender. A message with a file its sender may not give is refused whole, with a `ValidationError` that names the file. A host that turns emails into messages should leave such files out first (`TicketAttachment.check`), or the email is lost with them. The type is only what the sender said it is.

- **Bytes without a message.** The bytes are stored while the message's transaction is open. If it then fails to commit, they stay in the blob store, and nothing names them.
- **Erasing.** `Attachments.erase(id)` removes a file for good, and its message no longer lists it. To erase all the files of a message, give `Retention.purge` its `{ entityKind: "TicketMessage", entityId }`.
- **The audit trail.** A file's events are about its message. Give `AuditTrail.subscriber` both `Attachments.auditTrail` and the provider's ([`TicketSubscriber.attachmentTrail`](../orm/service.md#subscribers)), and they are in the ticket's trail too.

## When parties are merged

A merged party's tickets move to the party that replaced it, as requester and as organisation, when the host's [dispatcher](../core/events.md) runs the provider's subscriber (the database package's [`TicketSubscriber.repointMerged`](../orm/service.md#subscribers)). Until it has run, the survivor's list lacks the merged party's tickets.

A message never changes, so it keeps the id of the party that wrote it, and `Parties.get` answers that id with the survivor. A ticket opened for a merged party, or linked to one, names the survivor from the start.

## Finding tickets

`find` takes core's `Query` ([repositories](../core/repositories.md)), whose `search` looks in the subject, plus `requester`, `organisation`, `assignee`, `queue`, `record`, `guestEmail` (in any case) and conditions on [extension fields](../core/extensions.md). It sorts by `dueAt`, when a ticket is [next due](targets.md), and filters by a range of it. Results come a page at a time. A customer's `find` takes `status`, `organisationId`, `search` and which are `latest`.

## Events (`./TicketEvent`)

`service.ticket.opened`, `.updated`, `.replied`, `.note-added`, `.assigned`, `.queued`, `.status-changed`, `.resolved`, `.rated`, `.closed`, `.reopened`, `.target-near`, `.target-missed`, `.retargeted`, `.article-linked`, `.record-linked`, `.record-unlinked`, `.requester-linked` and `.repointed`. `.updated` names the fields that changed. A payload carries ids, statuses and article references, never a subject, a message, a comment, a name or an address: a subscriber that emails the customer loads the ticket. `.note-added` is separate from `.replied`, so one that notifies customers cannot send a note by mistake.

## Web APIs (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), each surface as these groups, and two for [targets and reports](targets.md#events-and-apis):

| Group | HTTP | RPC | Serves |
| --- | --- | --- | --- |
| Staff | `HttpApi.StaffGroup`, under `/tickets` | `Rpc.StaffRpcs`, prefix `tickets.` | `Tickets` |
| Queues | `HttpApi.QueueGroup`, under `/ticket-queues` and `/ticket-routing` | `Rpc.QueueRpcs`, prefix `ticket-queues.` | `Queues` and `TicketRouting` |
| Canned responses | `HttpApi.ResponseGroup`, under `/canned-responses` | `Rpc.ResponseRpcs`, prefix `canned-responses.` | `CannedResponses` |
| Customers | `HttpApi.CustomerGroup`, under `/customer-tickets` | `Rpc.CustomerRpcs`, prefix `customer-tickets.` | `CustomerTickets`, and `openAsGuest` |

Serve any of them alone. The customers' schemas have no field for an internal note, so neither do its OpenAPI document and its typed clients. `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
import * as TicketsHttpApi from "@thomasfosterau/effect-biz/service/HttpApi";

// A help centre's API, with the customers' tickets among its groups.
const HelpCentre = HttpApi.make("help-centre").add(TicketsHttpApi.CustomerGroup);

export const TicketsLive = HttpApiBuilder.group(HelpCentre, "customer-tickets", (handlers) =>
  handlers.handleAll(TicketsHttpApi.customerHandlers),
);

console.log("/customer-tickets/{id}/reply" in OpenApi.fromApi(HelpCentre).paths); // true
```

[The CRM's guide](../crm/apis.md) has a complete host, with its caller and its services.

- **The caller's principal.** Name it in what `Api.RequestContext` returns, as the services authorise each command themselves.
- **A guest's form** is `POST /customer-tickets/open-as-guest`, for a caller that is the form's system principal. Limiting its rate is still yours.
- **Versions.** A command that changes a ticket needs `meta.version`. A reply may leave it out.
- **Retries.** Opening a ticket and adding a message take an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **Lists.** Staff filter by `requesterId`, `organisationId`, `queueId`, `dueBefore`, and `assigneeType` with `assigneeId`, beside `filter`. Customers filter by `filter[status]`, `organisationId` and `searchText`, ordered by `latestBy`. A list by a guest's address is on RPC only (`concerning.guestEmail`), as a URL would put the address in access logs.
- **Files.** Over HTTP a message's `attachments` are part of the JSON document, each `{ "name", "contentType", "content" }` with its bytes in base64, which makes them a third larger. The rules are checked once the body has been read, so also limit the body itself (`HttpIncomingMessage.MaxBodySize`), a guest's form above all. `GET /tickets/{id}/attachments/{attachmentId}`, and the same under `/customer-tickets`, answers with the bytes for the browser to save, never to show: `application/octet-stream`, `Content-Disposition: attachment` and `nosniff`. Over RPC, `attachment.get` answers with the file and its bytes.
