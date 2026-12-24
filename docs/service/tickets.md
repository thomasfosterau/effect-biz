# Support tickets

A ticket is a request for help and the conversation about it. A signed-in customer opens one as themselves, a guest through a form, or staff on somebody's behalf. See also [parties](../party/parties.md), [authorisation](../core/authorization.md) and [extension fields](../core/extensions.md).

## What a ticket holds (`./Ticket`)

- **A number** the customer can quote, from the company's own sequence.
- **A requester**: a party, or a guest with an email address and perhaps a name. A guest's ticket linked to a party later keeps both.
- **An organisation**, when it was asked for one.
- **A subject**, a **category** (the host's own), a **priority** and the **channel** it came by.
- **A status**: `open`, `waiting-on-customer`, `resolved` or `closed`.
- **An assignee**: a staff account.
- **Articles**: references to help pages in the host's CMS, each `viewed-before` the ticket was opened or `sent-by-agent`.
- **Extensions**, the host's own.

Its messages are stored beside it. Each is written by a customer or by staff, is for the customer too or is an internal note, may come with [files](#files), and never changes.

## Numbering

A company needs a sequence for `Ticket.DOCUMENT_TYPE` before its first ticket, defined with core's [`NumberSequence.define`](../core/numbering.md). Tickets need no gap-free numbers, so `mode: "gaps-allowed"` keeps tickets opened at the same moment from waiting on each other.

## A help centre

`Tickets` is for staff and for the host itself: it shows internal notes, and its actions are granted to staff. `CustomerTickets` is what a customer's request reaches. It acts as the person their account is linked to, and what it returns has no field for a note, an assignee or a priority.

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";

const ana = Auth.Entity.ref("User", "ana");
const sam = Auth.Entity.ref("User", "sam");

// Staff: Ana may do anything with a party or a ticket. Customers: the ready-made rules.
const policies = [
  Auth.Policy.permit({ id: "staff", principal: Auth.Policy.eq(ana) }),
  ...TicketAccess.policies,
];
const model = Authorization.model({
  principals: ["User"],
  catalogues: [Parties.actions, TicketAccess.actions],
  entities: { User: PartyAccess.declaration },
});

// What the policies read: the party behind an account, and a ticket's requester and organisation.
const resolvers = Layer.unwrap(
  Effect.map(
    Effect.all({ User: PartyAccess.resolver(), Ticket: TicketAccess.resolver }),
    Authorization.layerResolvers,
  ),
);

const layer = Layer.mergeAll(Tickets.layer, CustomerTickets.layer(), Parties.layer).pipe(
  Layer.provide(Auth.Authorizer.Authorizer.layer({ policies, model })),
  Layer.provide(resolvers),
  Layer.provide([
    TicketRepository.layerMemory,
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    Extension.layerEmpty,
    Attachments.layer().pipe(
      Layer.provide([Attachments.layerRepositoryMemory, BlobStore.layerMemory]), // your own store
    ),
  ]),
  Layer.provideMerge(Layer.mergeAll(NumberSequence.layerMemory, EventRecorder.layer)),
  Layer.provideMerge(Layer.mergeAll(Company.layerMemory, UnitOfWork.layerMemory)),
  Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layer, Localisation.layerDefault)),
);

// A company, and how it numbers its tickets.
const setUp = Effect.gen(function* () {
  const { id } = yield* Company.create({
    legalName: "Acme Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  });
  yield* NumberSequence.define({
    companyId: id,
    documentType: Ticket.DOCUMENT_TYPE,
    pattern: NumberSequence.Pattern.make("T-{#}"),
  });
  return id;
});

// Runs an effect as a signed-in account.
const as =
  (account: Auth.Entity.EntityRef) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(Authorization.withActor(), Auth.Authorizer.CurrentPrincipal.provide(account));

const program = Effect.gen(function* () {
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

Effect.runPromise(
  Effect.flatMap(as(ana)(setUp), (companyId) => Tenancy.withCompany(program, companyId)).pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  ),
).then(console.log); // [["customer", "staff"], "NotFound"]
```

## Who sees a ticket (`./TicketAccess`)

`TicketAccess.policies` are ready-made rules for customers:

| Customer                                              | Sees it | Answers it |
| ----------------------------------------------------- | ------- | ---------- |
| The person who asked                                  | yes     | yes        |
| A contact of its organisation whose role is `manager` | yes     | no         |
| Any other contact of its organisation                 | no      | no         |
| Anybody else, or an account linked to nobody          | no      | no         |

They read the party module's links and relationships for every request, so removing either ends the access at once. A ticket a customer may not see is `NotFound`, as though it did not exist, and `find` leaves it out within the query, so no page is short and no cursor gives it away.

To change the rules, write effect-auth policies over the `customer-` actions. They may read a ticket's `requester`, `organisation`, `assignee`, `status`, `channel` and `priority`, and an account's `party`, `contactOf` and `managerOf`. Give the same list to the `Authorizer` and to `CustomerTickets.layer({ policies })`, which turns it into the filter of a customer's list: policies in only one of them make the list and a single read disagree. A rule for `ticket:customer-read` cannot read the `assignee`, which that filter does not support.

| Action | Asked by |
| --- | --- |
| `ticket:open`, `ticket:open-as-guest` | `open`, `openAsGuest` |
| `ticket:update` | `update` |
| `ticket:read` | `get`, `messages`, `attachment`, `suggestRequesters` |
| `ticket:list` | `find` |
| `ticket:reply`, `ticket:reply-as-requester`, `ticket:note` | `reply`, `replyAsRequester`, `addInternalNote` |
| `ticket:assign`, `ticket:set-status`, `ticket:link-article` | `assign` and `unassign`, `setStatus`, `linkArticle` |
| `ticket:link-requester`, `ticket:link-verified-guest` | `linkRequester`, `linkVerifiedGuest` |
| `ticket:customer-open`, `ticket:customer-read`, `ticket:customer-reply` | `CustomerTickets` |

`ticket:list` and `ticket:link-verified-guest` are on `Ticket::"*"`; the rest are on the ticket. `ticket:list` grants every ticket of the tenant.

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
- `update` corrects the subject, sets the category, the priority and the extensions, at any status.
- A closed ticket takes no reply from either side until it is reopened, but still takes an internal note.
- Each command except `addInternalNote` takes the version the caller loaded as an optional last argument, and fails with `ConcurrencyConflict` if the ticket has changed. One that would change nothing writes and records nothing.

## On a party's timeline (`./TicketTimeline`)

Give `TicketTimeline.source` to the CRM module's [timeline](../crm/activities.md), with `Timeline.layer(Effect.all([TicketTimeline.source]))`, and the timelines of a ticket's requester and organisation say when it was opened, resolved, closed and reopened. Each entry has the ticket's number and subject and opens the ticket. No message is an entry, so an internal note never is. Whoever may read the timeline sees the entries, whatever the policies on tickets say.

Tickets keep these times as `milestones`. For a ticket stored before they did, only its opening is known.

## Files

Every command that writes a message takes `attachments`: `open`, `openAsGuest`, `reply`, `replyAsRequester` and `addInternalNote`, and a customer's `open` and `reply`. A file is sent with its message or not at all, so a guest, who cannot come back to the ticket, sends theirs with the form.

`messages` gives each message with its files' ids, names, media types and sizes. `attachment(ticketId, attachmentId)` gives one file's bytes. **A file is seen by whoever sees its message**: a customer gets `NotFound` for one on an internal note, on somebody else's ticket, or on another ticket than the one they name.

Core's [`Attachments`](../core/records.md#attachments) stores the files, so provide `Attachments.layer()` over your own `BlobStore`. Read there what is left to the host, a scan for malware above all.

What a sender may give is `TicketAttachment.Rules`, for one message:

| Sender | Commands | Files | Together | Types |
| --- | --- | --- | --- | --- |
| Guest | `openAsGuest` | 3 | 5 MiB | PNG, JPEG, GIF, WebP and PDF |
| Customer | all of `CustomerTickets`, and `replyAsRequester` | 5 | 10 MiB | those, HEIC, text, CSV, Word and Excel |
| Staff | the rest of `Tickets` | 10 | 20 MiB | the same as a customer |

Provide other rules to the ticket services' layers to change them; `maxFiles: 0` takes no files from that sender. A message with a file its sender may not give is refused whole, with a `ValidationError` that names the file. A host that turns emails into messages should leave such files out first (`TicketAttachment.check`), or the email is lost with them. The type is only what the sender said it is.

- **Bytes without a message.** The bytes are stored while the message's transaction is open. If it then fails to commit, they stay in the blob store, and nothing names them.
- **Erasing.** `Attachments.erase(id)` removes a file for good, and its message no longer lists it. To erase all the files of a message, give `Retention.purge` its `{ entityKind: "TicketMessage", entityId }`.
- **The audit trail.** A file's events are about its message. Give `AuditTrail.subscriber` both `Attachments.auditTrail` and `TicketSubscriber.attachmentTrail`, and they are in the ticket's trail too.

## When parties are merged

`TicketSubscriber.repointMerged` moves a merged party's tickets to the party that replaced it, as requester and as organisation. Give it to the host's [dispatcher](../core/events.md): `Dispatcher.layer(Effect.all([TicketSubscriber.repointMerged]))`. Until it has run, the survivor's list lacks the merged party's tickets.

A message never changes, so it keeps the id of the party that wrote it, and `Parties.get` answers that id with the survivor. A ticket opened for a merged party, or linked to one, names the survivor from the start.

## Finding tickets

`find` takes core's `Query` ([repositories](../core/repositories.md)), whose `search` looks in the subject, plus `requester`, `organisation`, `assignee`, `guestEmail` (in any case) and conditions on [extension fields](../core/extensions.md). Results come a page at a time. A customer's `find` takes `status`, `organisationId`, `search` and which are `latest`.

## Storing tickets in a database (`./Sql`)

`Sql.layer` provides the repositories over Postgres, SQLite or Cloudflare D1, in place of `TicketRepository.layerMemory`. Create the tables with the SQL module's [migrator](../sql/migrations.md), whose module for core goes first:

```ts
import { Effect, Layer } from "effect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlAttachments from "@thomasfosterau/effect-biz/sql/SqlAttachments";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as ServiceSql from "@thomasfosterau/effect-biz/service/Sql";

// Everything a ticket needs of the database: give it to `Tickets.layer`, `CustomerTickets.layer()`
// and, with your own `BlobStore`, `Attachments.layer()`.
const stores = Layer.mergeAll(
  ServiceSql.layer,
  SqlAttachments.layer,
  SqlNumberSequences.layer,
  SqlOutbox.layer(),
).pipe(
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
);

const migrate = Migrator.run([Foundation.module, ServiceSql.module]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length),
); // 5
```

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `tickets` | One row for each ticket. Its articles and what a guest gave of themselves are JSON columns, because they are only read and written with the ticket. |
| `ticket_messages` | One row for each message and internal note. |

A ticket's requester, guest's address and assignee are columns the database computes from that JSON, so lists by requester, organisation, assignee, status and address each use an index. `find` filters and sorts by `companyId`, `number`, `subject`, `channel`, `priority`, `status`, `openedAt` and `lastMessageAt`; any other field is a `ValidationError`. SQLite and D1 ignore the case of ASCII letters only, in a guest's address and in `search`.

## Events (`./TicketEvent`)

`service.ticket.opened`, `.updated`, `.replied`, `.note-added`, `.assigned`, `.status-changed`, `.resolved`, `.closed`, `.reopened`, `.article-linked`, `.requester-linked` and `.repointed`. `.updated` names the fields that changed. A payload carries ids, statuses and article references, never a subject, a message, a name or an address: a subscriber that emails the customer loads the ticket. `.note-added` is separate from `.replied`, so one that notifies customers cannot send a note by mistake.

## Web APIs (`./HttpApi` and `./Rpc`)

Both services are served over [JSON:API and RPC](../core/api.md), each surface as two groups:

| Group | HTTP | RPC | Serves |
| --- | --- | --- | --- |
| Staff | `HttpApi.StaffGroup`, under `/tickets` | `Rpc.StaffRpcs`, prefix `tickets.` | `Tickets` |
| Customers | `HttpApi.CustomerGroup`, under `/customer-tickets` | `Rpc.CustomerRpcs`, prefix `customer-tickets.` | `CustomerTickets`, and `openAsGuest` |

Serve either alone. The customers' schemas have no field for an internal note, so neither do its OpenAPI document and its typed clients. `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApi, HttpApiBuilder } from "effect/http-api";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as TicketsHttpApi from "@thomasfosterau/effect-biz/service/HttpApi";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";

// The host's API, with the staff's tickets among its groups.
const HostApi = HttpApi.make("host").add(TicketsHttpApi.StaffGroup);

const TicketsLive = HttpApiBuilder.group(HostApi, "tickets", (handlers) =>
  handlers.handleAll(TicketsHttpApi.staffHandlers),
);

const services = Tickets.layer.pipe(
  Layer.provide([
    TicketRepository.layerMemory,
    PartyRepository.layerMemory,
    Extension.layerEmpty,
    Attachments.layer().pipe(
      Layer.provide([Attachments.layerRepositoryMemory, BlobStore.layerMemory]), // your own store
    ),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(Layer.mergeAll(NumberSequence.layerMemory, EventRecorder.layer)),
  Layer.provideMerge(Layer.mergeAll(Company.layerMemory, UnitOfWork.layerMemory)),
  Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layer, Localisation.layerDefault)),
);

// A company, and how it numbers its tickets.
const setUp = Effect.gen(function* () {
  const { id } = yield* Company.create({
    legalName: "Acme Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  });
  yield* NumberSequence.define({
    companyId: id,
    documentType: Ticket.DOCUMENT_TYPE,
    pattern: NumberSequence.Pattern.make("T-{#}"),
  });
  return id;
});

const program = Effect.gen(function* () {
  const { ticketId } = yield* Tickets.Tickets.use((tickets) =>
    tickets.openAsGuest({
      subject: "Cannot sign in",
      message: "It says my password is wrong.",
      email: "sam@example.com",
    }),
  );
  const { tickets } = yield* Testing.httpClient(HostApi, ["tickets"]);
  const params = { id: ticketId };
  const read = yield* tickets["ticket.get"]({ params, query: {} });

  // An action's input is in the document's `meta`, with the version it was decided on.
  const version = read.data.meta?.version ?? 1;
  const resolved = yield* tickets["ticket.set-status"]({
    params,
    payload: { meta: { status: "resolved", version } },
  });
  const stale = yield* Effect.flip(
    tickets["ticket.set-status"]({ params, payload: { meta: { status: "open", version } } }),
  );
  return [resolved.data.attributes.status, stale._tag];
});

const tenantId = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
const ana = Auth.Entity.ref("User", "ana");

const run = Effect.gen(function* () {
  const companyId = yield* setUp;
  // One caller for every request. A real host works it out from each request's headers.
  const caller = { tenantId, companyId, actor: Authorization.toActor(ana), principal: ana };
  const live = TicketsLive.pipe(
    HttpRouter.provideRequest(Layer.succeedContext(yield* Effect.context<Tickets.Tickets>())),
    Layer.provideMerge(
      Layer.merge(JsonApi.layer, JsonApi.layerIdempotency(Idempotency.memoryStore())),
    ),
    Layer.provide(Api.layerCaller(caller)),
  );
  return yield* program.pipe(Effect.provide(live), Tenancy.withCompany(companyId));
});

Effect.runPromise(
  run.pipe(
    Effect.provide(services),
    Tenancy.withTenant(tenantId),
    Authorization.withActor(),
    Auth.Authorizer.CurrentPrincipal.provide(ana),
    Effect.scoped,
  ),
).then(console.log); // ["resolved", "ConcurrencyConflict"]
```

- **The caller's principal.** Name it in what `Api.RequestContext` returns, as the services authorise each command themselves.
- **A guest's form** is `POST /customer-tickets/open-as-guest`, for a caller that is the form's system principal. Limiting its rate is still yours.
- **Versions.** A command that changes a ticket needs `meta.version`. A reply may leave it out.
- **Retries.** Opening a ticket and adding a message take an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **Lists.** Staff filter by `requesterId`, `organisationId`, and `assigneeType` with `assigneeId`, beside `filter`. Customers filter by `filter[status]`, `organisationId` and `searchText`, ordered by `latestBy`. A list by a guest's address is on RPC only (`concerning.guestEmail`), as a URL would put the address in access logs.
- **Files.** Over HTTP a message's `attachments` are part of the JSON document, each `{ "name", "contentType", "content" }` with its bytes in base64, which makes them a third larger. The rules are checked once the body has been read, so also limit the body itself (`HttpIncomingMessage.MaxBodySize`), a guest's form above all. `GET /tickets/{id}/attachments/{attachmentId}`, and the same under `/customer-tickets`, answers with the bytes for the browser to save, never to show: `application/octet-stream`, `Content-Disposition: attachment` and `nosniff`. Over RPC, `attachment.get` answers with the file and its bytes.
