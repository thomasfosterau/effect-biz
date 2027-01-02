import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as LookUp from "../../src/LookUp.ts";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import type * as Dialect from "../../src/sql/Dialect.ts";
import type * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Crm from "../../src/crm/Crm.ts";
import { CrmStores } from "../../src/crm/internal/stores.ts";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
import * as Pipeline from "@thomasfosterau/effect-biz/crm/Pipeline";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as Segment from "@thomasfosterau/effect-biz/crm/Segment";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

/** The tenant most cases run under. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** Another tenant. */
export const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** The company most cases run for. */
export const company = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");

/** Another company of the tenant. */
export const otherCompany = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");

/** An extension of the host's that an event may carry. */
export const Campaign = Extension.make({
  entity: Lead.ENTITY,
  namespace: "acme.campaign",
  schema: Schema.String,
});

/** An extension of the host's that no event may carry. */
export const Hobby = Extension.make({
  entity: Lead.ENTITY,
  namespace: "acme.hobby",
  schema: Schema.String.pipe(PersonalData.annotate("identity")),
});

/** An extension of the host's of a party. */
export const Loyalty = Extension.make({
  entity: Party.ENTITY,
  namespace: "acme.loyalty",
  schema: Schema.Struct({ tier: Schema.Literals(["silver", "gold"]) }),
});

const { eq, isType } = Auth.Policy;

/** Ana does everything; the web form only captures; Lee works leads and segments but has no say over parties. */
const policies = [
  ...Array.map(
    [
      Party.ENTITY,
      Lead.ENTITY,
      Segment.ENTITY,
      Activity.ENTITY,
      Pipeline.ENTITY,
      Opportunity.ENTITY,
    ],
    (type) =>
      Auth.Policy.permit({
        id: `ana-manages-${type}`,
        principal: eq(Auth.Entity.ref("User", "ana")),
        resource: isType(type),
      }),
  ),
  Auth.Policy.permit({
    id: "form-captures",
    principal: eq(Auth.System.ref("web-form")),
    action: eq(Auth.Entity.ref("Action", Leads.actions.action("capture"))),
    resource: isType(Lead.ENTITY),
  }),
  Auth.Policy.permit({
    id: "lee-works-leads",
    principal: eq(Auth.Entity.ref("User", "lee")),
    resource: isType(Lead.ENTITY),
  }),
  Auth.Policy.permit({
    id: "lee-works-segments",
    principal: eq(Auth.Entity.ref("User", "lee")),
    resource: isType(Segment.ENTITY),
  }),
  ...LookUp.policies([Crm.lookUp]),
];

const model = Authorization.model({
  principals: ["User", "System"],
  catalogues: [
    Parties.actions,
    Profiles.customerActions,
    Leads.actions,
    Consents.actions,
    Segments.actions,
    Activities.actions,
    Timeline.actions,
    Pipelines.actions,
    Opportunities.actions,
  ],
});

/** Points for a referral, a business, and each repeated enquiry. */
export const rules: ReadonlyArray<LeadScoring.Rule> = [
  { name: "referred", points: 40, when: ({ source }) => source === "referral" },
  { name: "business", points: 25, when: (lead) => Option.isSome(lead.organisationName) },
  { name: "keen", points: 50, when: ({ enquiries }) => enquiries.length > 1 },
  { name: "no-address", points: -10, when: ({ email }) => Option.isNone(email) },
];

const midnight = DateTime.makeUnsafe("2026-03-01T00:00:00Z");

/** So many hours into a day that every module has entries for. */
export const hour = (hours: number) => DateTime.add(midnight, { hours });

/** An entry of another module's. */
const entry = (type: string, id: string, hours: number) =>
  new TimelineSource.TimelineEntry({
    id,
    type,
    at: hour(hours),
    title: id,
    detail: Option.none(),
    record: Option.none(),
  });

/** What other modules contribute to a timeline: the same to everybody's, some of it at the same times. */
const modules = [
  TimelineSource.fromEntries("sales", () =>
    Effect.succeed([
      entry("sales.quote-sent", "q1", 1),
      entry("sales.order-confirmed", "o1", 3),
      entry("sales.order-confirmed", "o2", 3),
    ]),
  ),
  TimelineSource.fromEntries("billing", () =>
    Effect.succeed([
      entry("billing.invoice-sent", "i2", 5),
      entry("billing.invoice-sent", "i1", 3),
      entry("billing.paid", "p1", 3),
    ]),
  ),
];

/** When parties last ordered, as a case sets it with {@link order}. */
class Orders extends Context.Service<
  Orders,
  Ref.Ref<HashMap.HashMap<Party.PartyId, DateTime.Utc>>
>()("tests/crm/Orders") {}

/** Has a party order now. */
export const order = Effect.fnUntraced(function* (partyId: Party.PartyId) {
  const now = yield* DateTime.now;
  yield* Ref.update(yield* Orders, HashMap.set(partyId, now));
});

const lastOrders = Layer.effect(
  LastOrders.LastOrders,
  Effect.map(Orders, (orders) => ({
    lastOrderedAt: (partyIds) =>
      Effect.map(
        Ref.get(orders),
        HashMap.filter((_, id) => partyIds.includes(id)),
      ),
  })),
).pipe(Layer.provideMerge(Layer.effect(Orders, Ref.make(HashMap.empty()))));

/** Where a suite keeps its data. */
export type Stores =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | Outbox.Outbox;

/** The CRM's services over `stores`, under the policies above, with everything beneath them exposed. */
export const servicesOver = <E>(stores: Layer.Layer<Stores, E>) =>
  Layer.merge(Crm.layer, Crm.layerTimeline(Effect.succeed(modules))).pipe(
    Layer.provideMerge(PartyDirectory.layer),
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model }))),
    Layer.provideMerge(Layer.mergeAll(EventRecorder.layer, LeadScoring.layer(rules), lastOrders)),
    Layer.provideMerge(CrmStores.layer),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provide(Extension.layer([Campaign, Hobby, Loyalty])),
  );

/** Runs an effect as a principal, for a company of a tenant. */
export const asPrincipal =
  (principal: Auth.Entity.EntityRef, tenantId = tenant, companyId = company) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(principal),
      Tenancy.withCompany(companyId),
      Tenancy.withTenant(tenantId),
    );

/** Runs an effect as a user. */
export const as = (user: string, tenantId = tenant, companyId = company) =>
  asPrincipal(Auth.Entity.ref("User", user), tenantId, companyId);

/** Runs an effect as the host's web form. */
export const asForm = asPrincipal(Auth.System.ref("web-form"));

/** An organisation's details. */
export const organisation = (legalName: string) =>
  new Party.Organisation({ legalName, tradingNames: [] });

/** A person's details. */
export const person = (givenName: string, familyName?: string) =>
  new Party.Person({
    givenName,
    familyName: Option.fromUndefinedOr(familyName),
    preferredName: Option.none(),
  });

/** An email address, as a way of reaching a party. */
export const emailOf = (value: string) => ({ kind: "email" as const, value });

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

/** Every event of a module's recorded for the tenant since the last call. */
export const takeEvents = (events: ReadonlyArray<{ readonly type: string }>) =>
  take(
    "test",
    Array.map(events, ({ type }) => type),
  );

/** Handles every event a subscriber is for, recorded since the last call. */
export const handleAll = Effect.fn("handleAll")(function* (subscriber: Subscriber.Subscriber) {
  const events = yield* take(subscriber.name, subscriber.types);
  yield* Effect.forEach(events, subscriber.handle, { concurrency: 1, discard: true });
});

/** What each call is refused with, or `"Accepted"`. */
export const refusalsOf = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(
    calls,
    Effect.match({ onSuccess: () => "Accepted", onFailure: ({ _tag }) => _tag }),
    { concurrency: 1 },
  );
