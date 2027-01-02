import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import type * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import type * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import type * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import type * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import type * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import type * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as PurchasingClient from "@thomasfosterau/effect-biz/purchasing/Client";
import * as PurchasingHttpApi from "@thomasfosterau/effect-biz/purchasing/HttpApi";
import * as PurchasingRpc from "@thomasfosterau/effect-biz/purchasing/Rpc";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves every part of purchasing. */
export const HostApi = PurchasingClient.PurchasingApi;

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** What the handlers of purchasing call. */
type Services =
  | PurchaseOrderDocuments.PurchaseOrderDocuments
  | PurchaseOrders.PurchaseOrders
  | PurchaseRequisitions.PurchaseRequisitions
  | PurchaseReturns.PurchaseReturns
  | Receiving.Receiving
  | Replenishment.Replenishment
  | RequestsForQuotation.RequestsForQuotation;

/** The purchasing services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.mergeAll(
    Layer.mergeAll(
      HttpApiBuilder.group(HostApi, "purchase-requisitions", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.requisitionHandlers),
      ),
      HttpApiBuilder.group(HostApi, "requests-for-quotation", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.requestHandlers),
      ),
      HttpApiBuilder.group(HostApi, "purchase-orders", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.orderHandlers),
      ),
      HttpApiBuilder.group(HostApi, "purchase-order-documents", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.orderDocumentHandlers),
      ),
      HttpApiBuilder.group(HostApi, "purchase-receiving", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.receivingHandlers),
      ),
      HttpApiBuilder.group(HostApi, "purchase-returns", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.returnHandlers),
      ),
      HttpApiBuilder.group(HostApi, "purchase-suggestions", (handlers) =>
        handlers.handleAll(PurchasingHttpApi.suggestionHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    PurchasingRpc.layerRequisitions,
    PurchasingRpc.layerRequests,
    PurchasingRpc.layerOrders,
    PurchasingRpc.layerOrderDocuments,
    PurchasingRpc.layerReceiving,
    PurchasingRpc.layerReturns,
    PurchasingRpc.layerSuggestions,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "purchase-requisitions",
      "requests-for-quotation",
      "purchase-orders",
      "purchase-order-documents",
      "purchase-receiving",
      "purchase-returns",
      "purchase-suggestions",
    ]),
    rpc: RpcTest.makeClient(PurchasingClient.PurchasingRpcs),
  },
  { concurrency: 1 },
);
