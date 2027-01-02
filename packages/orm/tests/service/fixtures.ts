import * as LookUp from "../../src/LookUp.ts";
import { eventsOf } from "../../../core/tests/trail.fixtures.ts";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
import * as TestClock from "effect/testing/TestClock";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import type * as Dialect from "../../src/sql/Dialect.ts";
import type * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Crm from "../../src/crm/Crm.ts";
import * as Service from "../../src/service/Service.ts";
import * as TicketTimeline from "../../src/service/TicketTimeline.ts";
import * as TicketSubscriber from "../../src/service/TicketSubscriber.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

/** The tenant most cases run under. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** Another tenant. */
export const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** Every event the package records. */
export const TICKET_EVENTS = eventsOf(TicketEvent);

/** An extension of the host's. */
export const Plan = Extension.make({
  entity: Ticket.ENTITY,
  namespace: "acme.plan",
  schema: Schema.String,
});

/** Ana is staff; the contact form opens guests' tickets; customers have the ready-made rules. */
const policies = [
  Auth.Policy.permit({
    id: "staff-manage-parties",
    principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
    resource: Auth.Policy.isType(Party.ENTITY),
  }),
  ...Array.map([Queue.ENTITY, RoutingRules.ENTITY, Profile.CUSTOMER_ENTITY], (type) =>
    Auth.Policy.permit({
      id: `staff-manage-${type}`,
      principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      resource: Auth.Policy.isType(type),
    }),
  ),
  ...Array.map(
    Array.filter(TicketAccess.actions.ids, (id) => !id.startsWith("ticket:customer-")),
    (id) =>
      Auth.Policy.permit({
        id: `staff-${id}`,
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
        action: Auth.Policy.eq(Auth.Entity.ref("Action", id)),
        resource: Auth.Policy.isType(Ticket.ENTITY),
      }),
  ),
  Auth.Policy.permit({
    id: "form-opens-guest-tickets",
    principal: Auth.Policy.eq(Auth.System.ref("contact-form")),
    action: Auth.Policy.eq(Auth.Entity.ref("Action", TicketAccess.actions.action("open-as-guest"))),
    resource: Auth.Policy.isType(Ticket.ENTITY),
  }),
  ...TicketAccess.policies,
  ...LookUp.policies([Service.lookUp, Crm.lookUp]),
];

const model = Authorization.model({
  principals: ["User", "System"],
  catalogues: [
    Parties.actions,
    TicketAccess.actions,
    Queues.actions,
    TicketRouting.actions,
    Profiles.customerActions,
  ],
  entities: { User: PartyAccess.declaration },
});

const resolvers = Layer.effect(
  Auth.Authorizer.EntityResolver,
  Effect.map(
    Effect.all({ User: PartyDirectory.resolver(), Ticket: Service.resolver }, { concurrency: 1 }),
    Authorization.composeResolvers,
  ),
);

/** Where a suite keeps its data: the database of the tickets, and core's own services beneath them. */
export type Stores =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | Attachments.AttachmentRepository
  | NumberSequence.NumberSequences
  | NumberSequence.SequenceDefinitions
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | Outbox.Outbox;

/** The CRM, whose timeline has the tickets of the suite, and which lets anybody do anything. */
const layerCrm = Layer.merge(
  Crm.layerTimeline(Effect.all([TicketTimeline.source], { concurrency: 1 })),
  Crm.layer,
).pipe(Layer.provide([Authorization.layerPermissive, LeadScoring.layerNone, LastOrders.layerNone]));

/** Both ticket services over `stores`, under the policies above, with everything beneath them exposed. */
export const servicesOver = <R, E, In>(stores: Layer.Layer<Stores | R, E, In>) =>
  Service.layer().pipe(
    Layer.provideMerge(PartyDirectory.layer),
    Layer.provideMerge(Attachments.layer().pipe(Layer.provide(BlobStore.layerMemory))),
    Layer.provideMerge(
      Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model })).pipe(
        Layer.provideMerge(resolvers),
      ),
    ),
    Layer.provideMerge(EventRecorder.layer),
    (services) => Layer.provideMerge(layerCrm, services),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provide(Extension.layer([Plan])),
  );

/** Runs an effect as a principal of a tenant. */
export const asPrincipal =
  (principal: Auth.Entity.EntityRef, tenantId = tenant) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(principal),
      Tenancy.withTenant(tenantId),
    );

/** Runs an effect as a user of a tenant. */
export const as = (user: string, tenantId = tenant) =>
  asPrincipal(Auth.Entity.ref("User", user), tenantId);

/** Runs an effect as the host's contact form. */
export const asForm = asPrincipal(Auth.System.ref("contact-form"));

/** Runs an effect for a new company that numbers its tickets. */
export const withCompany = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { id } = yield* Company.create({
      legalName: "Example Pty Ltd",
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
    return yield* Tenancy.withCompany(self, id);
  });

/** Creates a person, with an account linked to them when one is given. */
export const newPerson = Effect.fn("newPerson")(function* (givenName: string, user?: string) {
  const parties = yield* Parties.Parties;
  const { id } = yield* parties.create({
    details: new Party.Person({
      givenName,
      familyName: Option.none(),
      preferredName: Option.none(),
    }),
    contactMechanisms: [{ kind: "email", value: `${givenName.toLowerCase()}@example.com` }],
  });

  return user === undefined ? id : (yield* parties.linkAccount(id, { type: "User", id: user })).id;
});

/** Creates an organisation. */
export const newOrganisation = Effect.fn("newOrganisation")(function* (legalName: string) {
  const parties = yield* Parties.Parties;

  const details = new Party.Organisation({ legalName, tradingNames: [] });
  return (yield* parties.create({ details })).id;
});

/** A form's subject and message. */
export const request = { subject: "Cannot sign in", message: "It says my password is wrong." };

/**
 * Takes every event of these types recorded for the tenant, a round at a
 * time: an aggregate's next event is claimable only once the last is dispatched.
 */
const take = Effect.fn("take")(function* (
  name: string,
  types: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyArray<DomainEvent.Envelope>, BizError.Unavailable, Outbox.Outbox> {
  const outbox = yield* Outbox.Outbox;
  const claims = yield* outbox.claimBatch({
    owner: "test",
    subscriptions: [{ name, types }],
    limit: 500,
    leaseFor: "1 minute",
  });
  if (!Array.isReadonlyArrayNonEmpty(claims)) return [];
  yield* Effect.forEach(claims, outbox.markDispatched, { concurrency: 1, discard: true });

  return Array.appendAll(
    Array.map(claims, ({ envelope }) => envelope),
    yield* take(name, types),
  );
});

/** Every ticket event recorded for the tenant since the last call. */
export const takeEvents = take(
  "test",
  Array.map(TICKET_EVENTS, ({ type }) => type),
);

/** Handles every merge of parties since the last call, in the order given. */
export const handleMerges = Effect.fn("handleMerges")(function* (
  order: (
    events: ReadonlyArray<DomainEvent.Envelope>,
  ) => ReadonlyArray<DomainEvent.Envelope> = identity,
) {
  const subscriber = yield* TicketSubscriber.repointMerged;
  const events = yield* take(subscriber.name, subscriber.types);
  yield* Effect.forEach(order(events), subscriber.handle, { concurrency: 1, discard: true });
});

/**
 * Puts every ticket opened since the last call in its queue, several at a
 * time. On the real clock, as what has to start again waits first.
 */
export const routeOpened = Effect.gen(function* () {
  const subscriber = yield* TicketSubscriber.routeOpened;
  const events = yield* take(subscriber.name, subscriber.types);
  yield* Effect.forEach(events, subscriber.handle, { concurrency: "unbounded", discard: true });

  return events;
}).pipe(TestClock.withLive);

/** A guest's ticket, at version 1. */
export const newTicket = Effect.fn("newTicket")(function* () {
  const audit = yield* Audit.created;

  return new Ticket.Ticket({
    id: yield* Id.generate(Ticket.TicketId),
    companyId: yield* Id.generate(Tenancy.CompanyId),
    number: NumberSequence.DocumentNumber.make("T-0001"),
    subject: "Example",
    category: Option.none(),
    language: Option.none(),
    channel: "web",
    priority: "normal",
    status: "open",
    requester: new Ticket.GuestRequester({
      guest: new Ticket.GuestContact({ email: "guest@example.com", name: Option.none() }),
    }),
    organisationId: Option.none(),
    queueId: Option.none(),
    assignee: Option.none(),
    articles: [],
    openedAt: audit.createdAt,
    lastMessageAt: audit.createdAt,
    milestones: [],
    lastMilestoneAt: audit.createdAt,
    extensions: {},
    audit,
  });
});
