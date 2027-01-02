import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import type * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import type * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import type * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as ApprovalHttpApi from "@thomasfosterau/effect-biz/workflow/HttpApi";
import type * as Processes from "@thomasfosterau/effect-biz/workflow/Processes";
import * as ApprovalRpc from "@thomasfosterau/effect-biz/workflow/Rpc";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";
import { company, tenant } from "./fixtures.ts";

/** A host that serves the approvals and the processes. */
export const HostApi = HttpApi.make("host")
  .add(ApprovalHttpApi.ApprovalGroup)
  .add(ApprovalHttpApi.ProcessGroup);

/** What it serves over RPC. */
export const HostRpcs = ApprovalRpc.ApprovalRpcs.merge(ApprovalRpc.ProcessRpcs);

/** Makes the requests that follow come from a user of the company. */
export const signIn = (id: string) =>
  signInTo(tenant)(Auth.Entity.ref("User", id)).pipe(Tenancy.withCompany(company));

/** What the handlers call. */
type Services =
  | ApprovalPolicies.ApprovalPolicies
  | Approvals.Approvals
  | Delegations.Delegations
  | Processes.Processes;

/** The services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "approvals", (handlers) =>
      handlers.handleAll(ApprovalHttpApi.approvalHandlers),
    ).pipe(HttpRouter.provideRequest(services)),
    HttpApiBuilder.group(HostApi, "processes", (handlers) =>
      handlers.handleAll(ApprovalHttpApi.processHandlers),
    ).pipe(HttpRouter.provideRequest(services)),
    ApprovalRpc.layer,
    ApprovalRpc.processLayer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Effect.map(Testing.httpClient(HostApi, ["approvals"]), ({ approvals }) => approvals),
    processes: Effect.map(Testing.httpClient(HostApi, ["processes"]), ({ processes }) => processes),
    rpc: RpcTest.makeClient(HostRpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(HostRpcs);
