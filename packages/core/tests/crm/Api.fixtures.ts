import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import type * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import type * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import type * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import type * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import type * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import type * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as CrmHttpApi from "@thomasfosterau/effect-biz/crm/HttpApi";
import * as CrmRpc from "@thomasfosterau/effect-biz/crm/Rpc";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";

/** The tenant most cases run under. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** A host that serves every part of the CRM. */
export const HostApi = HttpApi.make("host")
  .add(CrmHttpApi.LeadGroup)
  .add(CrmHttpApi.LeadFormGroup)
  .add(CrmHttpApi.MarketingGroup)
  .add(CrmHttpApi.ActivityGroup)
  .add(CrmHttpApi.OpportunityGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The host's web form. */
export const form = Auth.System.ref("web-form");

/** The CRM's services. */
export type Services =
  | Activities.Activities
  | Consents.Consents
  | Leads.Leads
  | Opportunities.Opportunities
  | Pipelines.Pipelines
  | Segments.Segments
  | Timeline.Timeline;

/** The CRM's services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.mergeAll(
    Layer.mergeAll(
      HttpApiBuilder.group(HostApi, "leads", (handlers) =>
        handlers.handleAll(CrmHttpApi.leadHandlers),
      ),
      HttpApiBuilder.group(HostApi, "lead-forms", (handlers) =>
        handlers.handleAll(CrmHttpApi.leadFormHandlers),
      ),
      HttpApiBuilder.group(HostApi, "marketing", (handlers) =>
        handlers.handleAll(CrmHttpApi.marketingHandlers),
      ),
      HttpApiBuilder.group(HostApi, "activities", (handlers) =>
        handlers.handleAll(CrmHttpApi.activityHandlers),
      ),
      HttpApiBuilder.group(HostApi, "opportunities", (handlers) =>
        handlers.handleAll(CrmHttpApi.opportunityHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    CrmRpc.layerLeads,
    CrmRpc.layerLeadForm,
    CrmRpc.layerMarketing,
    CrmRpc.layerActivities,
    CrmRpc.layerOpportunities,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of the CRM. */
export const rpcs = CrmRpc.LeadRpcs.merge(
  CrmRpc.LeadFormRpcs,
  CrmRpc.MarketingRpcs,
  CrmRpc.ActivityRpcs,
  CrmRpc.OpportunityRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "leads",
      "lead-forms",
      "marketing",
      "activities",
      "opportunities",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(rpcs);
