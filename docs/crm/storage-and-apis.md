# Storing the CRM and serving it

The CRM's repositories have a layer over a database, and its services have two web surfaces. Use either without the other.

## Storing it in a database (`./Sql`)

`Sql.layer` provides every repository of the module over Postgres, SQLite or Cloudflare D1, in place of each one's `layerMemory`. Create the tables with the SQL module's [migrator](../sql/migrations.md):

```ts
import { Effect, Layer } from "effect";
import * as CrmSql from "@thomasfosterau/effect-biz/crm/Sql";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";

// Everything the CRM needs of the database: give it to `Leads.layer` and the others.
const stores = Layer.mergeAll(CrmSql.layer, PartySql.layer, SqlOutbox.layer()).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
);

const migrate = Migrator.run([Foundation.module, PartySql.module, CrmSql.module]);

Effect.runPromise(migrate.pipe(Effect.provide(stores))).then((applied) =>
  console.log(applied.length > 0),
); // true
```

| Table (with the prefix `effect_biz_`) | Holds |
| --- | --- |
| `leads` | One row for each lead. Its enquiries are a JSON column. |
| `consents` | One row for each party and channel, with its changes as JSON. |
| `segments` | One row for each segment, with its criteria or its members as JSON. |
| `activities` | One row for each activity. |
| `pipelines` | One row for each pipeline, with its stages as JSON. |
| `opportunities` | One row for each opportunity, with its stage history as JSON. |
| `crm_lookups` | What leads and activities are found by that is in no column: a lead's email address, phone number, name and parties, and an activity's parties and records. |

The lookups are written in the same transaction as their lead or activity. They hold personal data, so whatever erases or exports a person's data has to include them. Lists by owner, assignee, stage, status, party and due date each use an index. A `find` that filters or sorts by any field but those each repository names is a `ValidationError`. SQLite and D1 ignore the case of ASCII letters only.

## Web APIs (`./HttpApi` and `./Rpc`)

The services are served over [JSON:API and RPC](../core/api.md), a group for each part, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `LeadGroup`, `leadHandlers` | `LeadRpcs`, `layerLeads` | `leads.` | `Leads`, but `capture` |
| `LeadFormGroup`, `leadFormHandlers` | `LeadFormRpcs`, `layerLeadForm` | `lead-forms.` | `Leads.capture`, for a website |
| `MarketingGroup`, `marketingHandlers` | `MarketingRpcs`, `layerMarketing` | `marketing.` | `Consents` and `Segments` |
| `ActivityGroup`, `activityHandlers` | `ActivityRpcs`, `layerActivities` | `activities.` | `Activities` and `Timeline` |
| `OpportunityGroup`, `opportunityHandlers` | `OpportunityRpcs`, `layerOpportunities` | `opportunities.` | `Pipelines` and `Opportunities` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer.

```ts
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApi, HttpApiBuilder } from "effect/http-api";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Idempotency from "@thomasfosterau/effect-jsonapi/Idempotency";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as CrmHttpApi from "@thomasfosterau/effect-biz/crm/HttpApi";
import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
import * as LeadRepository from "@thomasfosterau/effect-biz/crm/LeadRepository";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";

// The host's API, with the CRM's leads among its groups.
const HostApi = HttpApi.make("host").add(CrmHttpApi.LeadGroup);

const LeadsLive = HttpApiBuilder.group(HostApi, "leads", (handlers) =>
  handlers.handleAll(CrmHttpApi.leadHandlers),
);

const services = Leads.layer.pipe(
  Layer.provide(Parties.layer),
  Layer.provide([
    ConsentRepository.layerMemory,
    LeadRepository.layerMemory,
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    LeadScoring.layer([]),
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide([EventRecorder.layer, UnitOfWork.layerMemory]),
  Layer.provide([Outbox.layerMemory, Id.layer, Localisation.layerDefault]),
);

// One caller for every request. A real host works it out from each request's headers.
const ana = Auth.Entity.ref("User", "ana");
const caller = {
  tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
  companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
  actor: Authorization.toActor(ana),
  principal: ana,
};

const live = LeadsLive.pipe(
  HttpRouter.provideRequest(services),
  Layer.provideMerge(
    Layer.merge(JsonApi.layer, JsonApi.layerIdempotency(Idempotency.memoryStore())),
  ),
  Layer.provideMerge(services),
  Layer.provide(Api.layerCaller(caller)),
);

const program = Effect.gen(function* () {
  const { leads } = yield* Testing.httpClient(HostApi, ["leads"]);
  const { data: lead } = yield* leads["lead.create"]({
    headers: {},
    payload: {
      data: {
        type: "leads",
        attributes: { organisationName: "Acme", email: "sam@example.com", source: "trade-show" },
      },
    },
  });
  // An action's input is in the document's `meta`, with the version it was decided on.
  const contacted = yield* leads["lead.set-status"]({
    params: { id: lead.id },
    payload: { meta: { status: "contacted", version: lead.meta?.version ?? 1 } },
  });
  // A search by what reaches a person is a `POST`, which leaves nothing in the URL.
  const found = yield* leads["lead.search"]({
    payload: { meta: { query: {}, page: {}, holding: { email: "sam@example.com" } } },
  });
  return [contacted.data.attributes.status, found.data.length];
});

Effect.runPromise(program.pipe(Effect.provide(live), Effect.scoped)).then(console.log); // ["contacted", 1]
```

- **The caller's principal.** Name it in what `Api.RequestContext` returns, as the services authorise each command themselves.
- **A website's form** is `POST /leads/capture`, for a caller that is the form's system principal. It answers `204` whoever is asking about whom. Limiting its rate and filtering spam are still yours.
- **Personal data stays out of URLs**, which end up in access logs. `GET /leads` filters by `filter`, `partyId`, and `ownerType` with `ownerId`; `POST /leads/search` also takes a name, an email address or a phone number.
- **Versions.** A command that changes something stored needs `meta.version`.
- **Retries.** Whatever makes something new takes an `Idempotency-Key`, so provide `JsonApi.layerIdempotency` with a store that lasts.
- **`type` is taken.** JSON:API keeps that name for itself, so an activity's type is `activityType` and a timeline entry's is `entryType` over HTTP. RPC has both as `type`.
- **Reminders are not served.** Call `Activities.raiseReminders` on a schedule in the host.
