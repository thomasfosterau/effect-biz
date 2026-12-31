import { eventsOf } from "../trail.fixtures.ts";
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
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as ActivityRepository from "@thomasfosterau/effect-biz/crm/ActivityRepository";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as CustomerTickets from "../../src/service/CustomerTickets.ts";
import * as Ticket from "../../src/service/Ticket.ts";
import * as TicketAccess from "../../src/service/TicketAccess.ts";
import * as TicketEvent from "../../src/service/TicketEvent.ts";
import * as TicketRepository from "../../src/service/TicketRepository.ts";
import * as TicketTimeline from "../../src/service/TicketTimeline.ts";
import * as Tickets from "../../src/service/Tickets.ts";
import * as TicketSubscriber from "../../src/service/TicketSubscriber.ts";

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
];

const model = Authorization.model({
  principals: ["User", "System"],
  catalogues: [Parties.actions, TicketAccess.actions],
  entities: { User: PartyAccess.declaration },
});

const resolvers = Layer.effect(
  Auth.Authorizer.EntityResolver,
  Effect.map(
    Effect.all({ User: PartyAccess.resolver(), Ticket: TicketAccess.resolver }, { concurrency: 1 }),
    Authorization.composeResolvers,
  ),
);

/** Where a suite keeps its data: tickets, and core's own services beneath them. */
export type Stores =
  | TicketRepository.TicketRepository
  | TicketRepository.MessageRepository
  | Attachments.AttachmentRepository
  | NumberSequence.NumberSequences
  | NumberSequence.SequenceDefinitions
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | Outbox.Outbox;

/** The CRM's timeline, over the tickets of the suite and activities in memory. */
const layerTimeline = Layer.merge(
  Timeline.layer(Effect.all([TicketTimeline.source], { concurrency: 1 })),
  Activities.layer,
).pipe(Layer.provide([ActivityRepository.layerMemory, Authorization.layerPermissive]));

/** Both ticket services over `stores`, under the policies above, with everything beneath them exposed. */
export const servicesOver = <R, E, In>(stores: Layer.Layer<Stores | R, E, In>) =>
  Layer.mergeAll(Tickets.layer, CustomerTickets.layer(), Parties.layer).pipe(
    Layer.provideMerge(Attachments.layer().pipe(Layer.provide(BlobStore.layerMemory))),
    Layer.provideMerge(
      Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model })).pipe(
        Layer.provideMerge(resolvers),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        PartyRepository.layerMemory,
        ProfileRepository.layerMemory,
        EventRecorder.layer,
      ),
    ),
    (services) => Layer.provideMerge(layerTimeline, services),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provide(Extension.layer([Plan])),
  );

/** Everything in memory. */
export const storesMemory = Layer.mergeAll(
  TicketRepository.layerMemory,
  Attachments.layerRepositoryMemory,
  NumberSequence.layerMemory,
  Subscriber.layerInboxMemory,
).pipe(
  Layer.provideMerge(Layer.merge(Company.layerMemory, UnitOfWork.layerMemory)),
  Layer.provideMerge(Outbox.layerMemory),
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

/** A guest's ticket, at version 1. */
export const newTicket = Effect.fn("newTicket")(function* () {
  const audit = yield* Audit.created;

  return new Ticket.Ticket({
    id: yield* Id.generate(Ticket.TicketId),
    companyId: yield* Id.generate(Tenancy.CompanyId),
    number: NumberSequence.DocumentNumber.make("T-0001"),
    subject: "Example",
    category: Option.none(),
    channel: "web",
    priority: "normal",
    status: "open",
    requester: new Ticket.GuestRequester({
      guest: new Ticket.GuestContact({ email: "guest@example.com", name: Option.none() }),
    }),
    organisationId: Option.none(),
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
