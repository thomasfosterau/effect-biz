import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as ApprovalHttpApi from "../../src/workflow/HttpApi.ts";
import * as ApprovalRpc from "../../src/workflow/Rpc.ts";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";
import { company, servicesOver, storesMemory, tenant } from "./approvalFixtures.ts";

/** A host that serves the approvals. */
export const HostApi = HttpApi.make("host").add(ApprovalHttpApi.ApprovalGroup);

/** Makes the requests that follow come from a user of the company. */
export const signIn = (id: string) =>
  signInTo(tenant)(Auth.Entity.ref("User", id)).pipe(Tenancy.withCompany(company));

const services = servicesOver(storesMemory);

/** The approvals' services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  HttpApiBuilder.group(HostApi, "approvals", (handlers) =>
    handlers.handleAll(ApprovalHttpApi.approvalHandlers),
  ).pipe(HttpRouter.provideRequest(services)),
  ApprovalRpc.layer,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Effect.map(Testing.httpClient(HostApi, ["approvals"]), ({ approvals }) => approvals),
    rpc: RpcTest.makeClient(ApprovalRpc.ApprovalRpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(ApprovalRpc.ApprovalRpcs);
