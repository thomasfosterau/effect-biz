import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as CrmHttpApi from "../../src/crm/HttpApi.ts";
import * as CrmRpc from "../../src/crm/Rpc.ts";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";
import { servicesOver, storesMemory, tenant } from "./fixtures.ts";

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

const services = servicesOver(storesMemory);

/** The CRM's services over both surfaces, in memory. */
export const host = Layer.mergeAll(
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
