# Support tickets, in your database

`@thomasfosterau/effect-biz-orm/service/Service` is a provider of [support tickets](../service/README.md): it keeps each company's tickets, the messages on them, its queues, its response targets and its canned responses in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that tickets need.

## Example

`Service.layer()` provides `Tickets`, `CustomerTickets`, `Queues`, `TicketRouting`, `TicketTargets` and `CannedResponses`, over the tables that `Service.module` makes. `answer` is the tickets guide's own example, which knows nothing of any of it:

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
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlAttachments from "@thomasfosterau/effect-biz-orm/sql/SqlAttachments";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

const answer = Effect.gen(function* () {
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
// The tables, a company, and how it numbers its tickets.
const setUp = Effect.gen(function* () {
  yield* Migrator.run([Foundation.module, PartyDirectory.module, Service.module]);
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

const layer = Service.layer().pipe(
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide([
    Authorization.layerPermissive, // allows everything: give your own policies instead
    Authorization.layerResolvers({}), // and what your policies read
    Extension.layerEmpty,
    Attachments.layer().pipe(
      Layer.provide([SqlAttachments.layer, BlobStore.layerMemory]), // your own store of files
    ),
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provideMerge(EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer()))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  Effect.flatMap(setUp, (companyId) => Tenancy.withCompany(answer, companyId)).pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // ["T-0001", "open"]
```

Run the migrations with those of the host's other modules, before anything uses tickets ([Migrations](../sql/migrations.md)). It reads [parties](party.md) through their services, [as a system principal](reading-others.md): allow `service.look-up` `party:read`, `party:list` and `customer-profile:read`, which `Service.lookUp` lists.

## A help centre

Signed-in customers see only their own tickets, by policies. `portal` is [the guide's program](../service/tickets.md#a-help-centre); the rest is what lets its staff and its customer do what they do:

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
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlAttachments from "@thomasfosterau/effect-biz-orm/sql/SqlAttachments";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as LookUp from "@thomasfosterau/effect-biz-orm/LookUp";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

const ana = Auth.Entity.ref("User", "ana"); // on the staff
const sam = Auth.Entity.ref("User", "sam"); // a customer

// Runs an effect as a signed-in account.
const as =
  (account: Auth.Entity.EntityRef) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(Authorization.withActor(), Auth.Authorizer.CurrentPrincipal.provide(account));

const portal = Effect.gen(function* () {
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

// Staff: Ana may do anything with a party or a ticket. Customers: the ready-made rules.
const policies = [
  Auth.Policy.permit({ id: "staff", principal: Auth.Policy.eq(ana) }),
  ...TicketAccess.policies,
  // What support looks up of who asks.
  ...LookUp.policies([Service.lookUp]),
];
const model = Authorization.model({
  principals: ["User", Auth.System.entityType],
  catalogues: [Parties.actions, Profiles.customerActions, TicketAccess.actions],
  entities: { User: PartyAccess.declaration },
});

// What the policies read: the party behind an account, and a ticket's requester and organisation.
const resolvers = Layer.unwrap(
  Effect.map(
    Effect.all({ User: PartyDirectory.resolver(), Ticket: Service.resolver }),
    Authorization.layerResolvers,
  ),
);

// The tables, a company, and how it numbers its tickets.
const setUp = Effect.gen(function* () {
  yield* Migrator.run([Foundation.module, PartyDirectory.module, Service.module]);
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

const layer = Service.layer().pipe(
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide(Auth.Authorizer.Authorizer.layer({ policies, model })),
  Layer.provide(resolvers),
  Layer.provide([
    Extension.layerEmpty,
    Attachments.layer().pipe(
      Layer.provide([SqlAttachments.layer, BlobStore.layerMemory]), // your own store of files
    ),
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provideMerge(EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer()))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

Effect.runPromise(
  Effect.flatMap(as(ana)(setUp), (companyId) => Tenancy.withCompany(portal, companyId)).pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  ),
).then(console.log); // [["customer", "staff"], "NotFound"]
```

### Who may see a ticket

`Service.resolver` is what a policy reads a ticket through: name it `Ticket` among the host's resolvers, beside the party module's.

`Service.layer({ policies })` takes the customers' rules where they are not `TicketAccess.policies`. It turns them into the filter of a customer's list, so give it the same ones as the `Authorizer`. It needs the `EntityResolver` that the `Authorizer` was given.

## Subscribers

Give the host's `Dispatcher` the first two: `repointMerged` moves a merged party's tickets to the party that replaced it, and `routeOpened` puts each new ticket in its [queue](../service/queues.md). Give its audit trail `attachmentTrail`, which puts a message's files in the trail of their ticket:

```ts
import { Effect } from "effect";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as CannedResponseEvent from "@thomasfosterau/effect-biz/service/CannedResponseEvent";
import * as QueueEvent from "@thomasfosterau/effect-biz/service/QueueEvent";
import * as TicketRoutingEvent from "@thomasfosterau/effect-biz/service/TicketRoutingEvent";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import * as TicketTargetsEvent from "@thomasfosterau/effect-biz/service/TicketTargetsEvent";
import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";

// Beside your other subscribers, in the host's `Dispatcher`.
export const subscribers = Effect.all([
  TicketSubscriber.repointMerged,
  TicketSubscriber.routeOpened,
  Effect.map(TicketSubscriber.attachmentTrail, (ofFiles) =>
    AuditTrail.subscriber([
      ...TicketEvent.auditTrail,
      ...QueueEvent.auditTrail,
      ...TicketRoutingEvent.auditTrail,
      ...TicketTargetsEvent.auditTrail,
      ...CannedResponseEvent.auditTrail,
      ...Attachments.auditTrail,
      ...ofFiles,
    ]),
  ),
]);

console.log(Effect.isEffect(subscribers)); // true
```

## The reports

[How many targets were met](../service/targets.md#the-report) and [how the help was rated](../service/ratings.md#the-report) are kept apart, for a host that wants them. Add `module` to the migrations, and `layer` beneath the reports:

```ts
import { Layer } from "effect";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as SqlTicketReports from "@thomasfosterau/effect-biz-orm/service/TicketReports";

export const reports = TicketReports.layer.pipe(Layer.provideMerge(SqlTicketReports.layer));

console.log(SqlTicketReports.module.name); // service-reports
```

## Orders and returns

`SalesLink` is for a host with the [sales module](sales.md) in the same database. `TicketOrders` starts a return, or a replacement at no price, from an order that is [on the ticket](../service/records.md) (`service.order-not-linked`):

```ts
import { Effect, Layer } from "effect";
import type * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/service/SalesLink";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";

// Customers see the orders and returns on their tickets that are their own.
const records = TicketRecords.layer(Effect.all([SalesLink.customerRecords]));

export const tickets = SalesLink.layer.pipe(
  Layer.provideMerge(Service.layer().pipe(Layer.provide(records))),
);

// Serve it from a route of your own.
export const sendBack = (id: Ticket.TicketId, input: SalesReturn.RequestInput) =>
  SalesLink.TicketOrders.use((orders) => orders.requestReturn(id, input));

console.log(Layer.isLayer(tickets)); // true
```

**Linked both ways.** The ticket names the return, and `Tickets.find({ record })` finds the ticket from the return, whose audit trail says so too. The return and its link commit together, or neither does.

**Started twice, there is one.** While a return that was started from a ticket for an order is under way, asking for another answers with that one, whatever it asks for; so does a second click, or two people at once. Once it is completed or rejected another may start. A replacement is the same, until it is fulfilled, closed, cancelled or archived.

**As the caller.** Whoever starts one needs `ticket:read`, `ticket:link-record` and `sales-order:read`; `sales-return:create` and `sales-return:read` for a return; and `sales-order:create` and `sales-order:override-price` for a replacement, as it sets the prices to nothing. The replacement is a draft, for the same customer and addresses, to confirm as any other. It sends goods again with nothing coming back; for what is sent back to be replaced, ask for a return whose disposition is `replace`.

**What a customer sees.** `customerRecords` shows the signed-in customer the orders and returns whose customer they are, or an organisation that they manage. Draft orders are left out. It reads them as the system principal of `SalesLink.lookUp`: [allow it](reading-others.md) its actions.

## On a party's timeline

`TicketTimeline.source` puts tickets on the CRM's [timeline](../crm/activities.md) of their requester and their organisation. [What it shows](../service/tickets.md#on-a-partys-timeline) is in the tickets guide.

```ts
import { Effect, Layer } from "effect";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as TicketTimeline from "@thomasfosterau/effect-biz-orm/service/TicketTimeline";

export const timeline = Crm.layerTimeline(Effect.all([TicketTimeline.source]));

console.log(Layer.isLayer(timeline)); // true
```

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `tickets` | One row for each ticket, with its articles, its milestones, its assignee, its clocks, its rating, its records and who asked as JSON. |
| `ticket_messages` | One row for each message and internal note. |
| `ticket_records` | One row for each record on each ticket, by which a record's tickets are found. |
| `ticket_queues` | One row for each queue, with its members as JSON. |
| `ticket_routing` | One row for each company that has set rules, with the rules as JSON. |
| `ticket_targets` | One row for each company that has set targets, with its hours and the targets as JSON. |
| `ticket_canned_responses` | One row for each canned response, with its articles and its queues as JSON. |
| `ticket_target_facts`, `ticket_rating_facts` | The reports: a row for each target that was met or missed, and one for each rated ticket. |
| `ticket_queue_turns` | One row for each queue that has given a ticket out: who had the last. Tickets that come to a queue at once take turns by its version. |

Lists by requester, organisation, queue, record, assignee, status, a guest's address and when they are due each use an index, some of them over a member of that JSON. `find` filters and sorts by `companyId`, `number`, `subject`, `channel`, `priority`, `status`, `openedAt`, `lastMessageAt` and `dueAt`; any other field is a `ValidationError`. SQLite and D1 ignore the case of ASCII letters only, in a guest's address and in `search`.

Tickets and messages hold personal data: what people wrote, in a rating too, and a guest's name and address. Privacy tooling must include both tables. The files are core's [attachments](../core/records.md#attachments), in tables and a store of their own.
