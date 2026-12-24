import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SalesHttpApi from "../../src/sales/HttpApi.ts";
import * as SalesRpc from "../../src/sales/Rpc.ts";
import { tenant } from "../catalogue/fixtures.ts";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";
import { servicesOver, storesMemory } from "./fixtures.ts";

/** A host that serves every part of sales. */
export const HostApi = HttpApi.make("host")
  .add(SalesHttpApi.QuotationGroup)
  .add(SalesHttpApi.OrderGroup)
  .add(SalesHttpApi.InvoicingGroup)
  .add(SalesHttpApi.ReturnGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

const services = servicesOver(storesMemory);

/** The sales services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "quotations", (handlers) =>
      handlers.handleAll(SalesHttpApi.quotationHandlers),
    ),
    HttpApiBuilder.group(HostApi, "sales-orders", (handlers) =>
      handlers.handleAll(SalesHttpApi.orderHandlers),
    ),
    HttpApiBuilder.group(HostApi, "sales-invoicing", (handlers) =>
      handlers.handleAll(SalesHttpApi.invoicingHandlers),
    ),
    HttpApiBuilder.group(HostApi, "sales-returns", (handlers) =>
      handlers.handleAll(SalesHttpApi.returnHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  SalesRpc.layerQuotations,
  SalesRpc.layerOrders,
  SalesRpc.layerInvoicing,
  SalesRpc.layerReturns,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of sales. */
export const rpcs = SalesRpc.QuotationRpcs.merge(
  SalesRpc.OrderRpcs,
  SalesRpc.InvoicingRpcs,
  SalesRpc.ReturnRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "quotations",
      "sales-orders",
      "sales-invoicing",
      "sales-returns",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(rpcs);
