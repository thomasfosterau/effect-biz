# Serving the CRM over the web (`./HttpApi` and `./Rpc`)

The CRM's services are served over [JSON:API and RPC](../core/api.md), a group for each part, so a host adds only the ones it uses:

| HTTP group and handlers | RPC group and layer | RPC prefix | Serves |
| --- | --- | --- | --- |
| `LeadGroup`, `leadHandlers` | `LeadRpcs`, `layerLeads` | `leads.` | `Leads`, but `capture` |
| `LeadFormGroup`, `leadFormHandlers` | `LeadFormRpcs`, `layerLeadForm` | `lead-forms.` | `Leads.capture`, for a website |
| `MarketingGroup`, `marketingHandlers` | `MarketingRpcs`, `layerMarketing` | `marketing.` | `Consents` and `Segments` |
| `ActivityGroup`, `activityHandlers` | `ActivityRpcs`, `layerActivities` | `activities.` | `Activities` and `Timeline` |
| `OpportunityGroup`, `opportunityHandlers` | `OpportunityRpcs`, `layerOpportunities` | `opportunities.` | `Pipelines` and `Opportunities` |

`./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. This host keeps its records with the [database package](../orm/crm.md); another provider's layer goes in the same place.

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
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as CrmHttpApi from "@thomasfosterau/effect-biz/crm/HttpApi";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlTesting from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";

// The host's API, with the CRM's leads among its groups.
const HostApi = HttpApi.make("host").add(CrmHttpApi.LeadGroup);

const LeadsLive = HttpApiBuilder.group(HostApi, "leads", (handlers) =>
  handlers.handleAll(CrmHttpApi.leadHandlers),
);

const modules = [Foundation.module, PartyDirectory.module, Crm.module];

const services = Crm.layer.pipe(
  Layer.provide(PartyDirectory.layer),
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    SqlCompanies.layer,
    LastOrders.layerNone,
    LeadScoring.layerNone,
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide(Layer.effectDiscard(Migrator.run(modules))),
  Layer.provide(SqlUnitOfWork.layer()),
  Layer.provide(SqlTesting.layerSqlite), // your own database instead
  Layer.provide([Id.layer, Localisation.layerDefault]),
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
