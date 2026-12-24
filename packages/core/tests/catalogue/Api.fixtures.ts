import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as CatalogueHttpApi from "../../src/catalogue/HttpApi.ts";
import * as CatalogueRpc from "../../src/catalogue/Rpc.ts";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";
import { servicesOver, storesMemory, tenant } from "./fixtures.ts";

/** A host that serves every part of the catalogue. */
export const HostApi = HttpApi.make("host")
  .add(CatalogueHttpApi.CatalogueGroup)
  .add(CatalogueHttpApi.SupplierProductGroup)
  .add(CatalogueHttpApi.PricingGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

const services = servicesOver(storesMemory);

/** The catalogue's services over both surfaces, in memory. */
export const host = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "catalogue", (handlers) =>
      handlers.handleAll(CatalogueHttpApi.catalogueHandlers),
    ),
    HttpApiBuilder.group(HostApi, "supplier-products", (handlers) =>
      handlers.handleAll(CatalogueHttpApi.supplierProductHandlers),
    ),
    HttpApiBuilder.group(HostApi, "pricing", (handlers) =>
      handlers.handleAll(CatalogueHttpApi.pricingHandlers),
    ),
  ).pipe(HttpRouter.provideRequest(services)),
  CatalogueRpc.layerCatalogue,
  CatalogueRpc.layerSupplierProducts,
  CatalogueRpc.layerPricing,
).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of the catalogue. */
export const rpcs = CatalogueRpc.CatalogueRpcs.merge(
  CatalogueRpc.SupplierProductRpcs,
  CatalogueRpc.PricingRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["catalogue", "supplier-products", "pricing"]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(rpcs);
