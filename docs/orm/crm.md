# Customer relationships, in your database

`@thomasfosterau/effect-biz-orm/crm/Crm` is a provider of the [CRM](../crm/README.md): it keeps each tenant's leads, consents, segments, activities, pipelines and opportunities in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package that the CRM needs.

## Example

`Crm.layer` provides every service but the timeline, over the tables that `Crm.module` makes. The policies and `fromFormToCustomer` are the [guide to leads](../crm/leads.md)' own, which know nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

// The web form may capture leads and do nothing else; Ana, in sales, does the rest.
const webForm = Auth.System.ref("web-form");
const ana = Auth.Entity.ref("User", "ana");
const { eq, isType, permit } = Auth.Policy;
const policies = [
  permit({
    id: "form-captures",
    principal: eq(webForm),
    action: eq(Auth.Entity.ref("Action", Leads.actions.action("capture"))),
    resource: isType(Lead.ENTITY),
  }),
  permit({ id: "sales-leads", principal: eq(ana), resource: isType(Lead.ENTITY) }),
  permit({ id: "sales-parties", principal: eq(ana), resource: isType(Party.ENTITY) }),
];
const model = Authorization.model({
  principals: ["User", "System"],
  catalogues: [Leads.actions, Parties.actions],
});

const enquiry = {
  person: { givenName: "Sam", familyName: "Lee" },
  organisationName: "Acme Pty Ltd",
  email: "sam@acme.example",
  source: "web-form",
};

const fromFormToCustomer = Effect.gen(function* () {
  const leads = yield* Leads.Leads;
  const parties = yield* Parties.Parties;
  const asForm = Auth.Authorizer.CurrentPrincipal.provide(webForm);

  // Sam sends the form twice, and is one lead.
  yield* leads.capture({ ...enquiry, message: "How much is it?" }).pipe(asForm);
  yield* leads.capture({ ...enquiry, message: "Any news?" }).pipe(asForm);
  const { items } = yield* leads.find({ isOpen: true });
  const lead = yield* Effect.fromNullishOr(items[0]);
  console.log(items.length, lead.enquiries.length); // 1 2

  yield* leads.setStatus(lead.id, "qualified");
  const converted = yield* leads.convert(lead.id);
  const { partyId, contactId } = yield* Effect.fromOption(converted.conversion);
  const contact = yield* parties.get(yield* Effect.fromOption(contactId));
  return [(yield* parties.get(partyId)).displayName, contact.displayName];
});

// The tables.
const migrate = Migrator.run([Foundation.module, PartyDirectory.module, Crm.module]);

const layer = Crm.layer.pipe(
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    SqlCompanies.layer, // the companies that parties' profiles are of
    LastOrders.layerNone, // or `CustomerOrders.layerLastOrders` of `./sales`
    LeadScoring.layer([
      { name: "business", points: 30, when: (lead) => Option.isSome(lead.organisationName) },
      { name: "keen", points: 20, when: (lead) => lead.enquiries.length > 1 },
    ]),
    Extension.layerEmpty,
    Auth.Authorizer.Authorizer.layer({ policies, model }),
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provide([Id.layer, Localisation.layerDefault]),
);

Effect.runPromise(
  Effect.andThen(migrate, fromFormToCustomer).pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.Authorizer.CurrentPrincipal.provide(ana),
  ),
).then(console.log); // ["Acme Pty Ltd", "Sam Lee"]
```

Run the migrations with those of the host's other modules, before anything uses the CRM ([Migrations](../sql/migrations.md)). It reads [parties](party.md) and their profiles through their services, [as a system principal](reading-others.md): allow `crm.look-up` `party:read`, `party:list` and `customer-profile:list`, which `Crm.lookUp` lists. It changes them as the caller.

## The timeline

`Crm.layerTimeline(sources)` provides [`Timeline`](../crm/activities.md#the-timeline): the activities here that are done, and what the host's other modules give. What this package keeps comes from [`TicketTimeline.source`](service.md#on-a-partys-timeline), [`SalesTimeline.source`](sales.md#on-a-customers-timeline) and [`PurchasingTimeline.source`](purchasing.md#on-a-suppliers-timeline).

```ts
import { Effect, Layer } from "effect";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as TicketTimeline from "@thomasfosterau/effect-biz-orm/service/TicketTimeline";

export const timeline = Crm.layerTimeline(Effect.all([TicketTimeline.source]));

console.log(Layer.isLayer(timeline)); // true
```

## Subscribers

Give these to the host's [`Dispatcher`](../core/events.md). Leave `winAccepted` out if the host does not use sales.

```ts
import { Effect } from "effect";
import * as ActivitySubscriber from "@thomasfosterau/effect-biz-orm/crm/ActivitySubscriber";
import * as ConsentSubscriber from "@thomasfosterau/effect-biz-orm/crm/ConsentSubscriber";
import * as LeadSubscriber from "@thomasfosterau/effect-biz-orm/crm/LeadSubscriber";
import * as OpportunitySubscriber from "@thomasfosterau/effect-biz-orm/crm/OpportunitySubscriber";
import * as SegmentSubscriber from "@thomasfosterau/effect-biz-orm/crm/SegmentSubscriber";

export const subscribers = Effect.all([
  // When parties are merged, their records name the survivor, and it keeps every "no" to marketing.
  LeadSubscriber.repointMerged,
  ConsentSubscriber.absorbMerged,
  SegmentSubscriber.repointMerged,
  ActivitySubscriber.repointMerged,
  OpportunitySubscriber.repointMerged,
  // The activities about a lead follow it to the parties it became.
  ActivitySubscriber.followConverted,
  // An opportunity that something was done about is not rotting.
  OpportunitySubscriber.noteActivities,
  // It is won when its quotation is accepted.
  OpportunitySubscriber.winAccepted,
]);

console.log(Effect.isEffect(subscribers)); // true
```

## How it is kept

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `leads` | One row for each lead. Its enquiries are a JSON column. |
| `consents` | One row for each party and channel, with its changes as JSON. |
| `segments` | One row for each segment, with its criteria or its members as JSON. |
| `activities` | One row for each activity. |
| `pipelines` | One row for each pipeline, with its stages as JSON. |
| `opportunities` | One row for each opportunity, with its stage history as JSON. |
| `crm_lookups` | What leads and activities are found by that is in no column: a lead's email address, phone number, name and parties, and an activity's parties and records. |

The lookups are written in the same transaction as their lead or activity. Lists by owner, assignee, stage, status, party and due date each use an index. A `find` that filters or sorts by any field but those that `Crm.layer`'s documentation names is a `ValidationError`. SQLite and D1 ignore the case of ASCII letters only.

Leads, activities and lookups hold personal data: names, addresses and what people wrote. Whatever erases or exports a person's data has to include them.
