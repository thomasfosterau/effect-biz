import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import type * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import type * as SalesDocuments from "@thomasfosterau/effect-biz/sales/SalesDocuments";
import type * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import type * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import type * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SalesHttpApi from "@thomasfosterau/effect-biz/sales/HttpApi";
import * as SalesRpc from "@thomasfosterau/effect-biz/sales/Rpc";
import { tenant } from "../catalogue/fixtures.ts";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves every part of sales. */
export const HostApi = HttpApi.make("host")
  .add(SalesHttpApi.QuotationGroup)
  .add(SalesHttpApi.OrderGroup)
  .add(SalesHttpApi.InvoicingGroup)
  .add(SalesHttpApi.ReturnGroup)
  .add(SalesHttpApi.ReportGroup)
  .add(SalesHttpApi.SalesDocumentGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** What the handlers of sales call. */
type Services =
  | Invoicing.Invoicing
  | Quotations.Quotations
  | SalesDocuments.SalesDocuments
  | SalesOrders.SalesOrders
  | SalesReports.SalesReports
  | SalesReturns.SalesReturns;

/** The sales services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.mergeAll(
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
      HttpApiBuilder.group(HostApi, "sales-reports", (handlers) =>
        handlers.handleAll(SalesHttpApi.reportHandlers),
      ),
      HttpApiBuilder.group(HostApi, "sales-documents", (handlers) =>
        handlers.handleAll(SalesHttpApi.documentHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    SalesRpc.layerQuotations,
    SalesRpc.layerOrders,
    SalesRpc.layerInvoicing,
    SalesRpc.layerReturns,
    SalesRpc.layerReports,
    SalesRpc.layerDocuments,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of sales. */
export const rpcs = SalesRpc.QuotationRpcs.merge(
  SalesRpc.OrderRpcs,
  SalesRpc.InvoicingRpcs,
  SalesRpc.ReturnRpcs,
  SalesRpc.ReportRpcs,
  SalesRpc.SalesDocumentRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, [
      "quotations",
      "sales-orders",
      "sales-invoicing",
      "sales-returns",
      "sales-reports",
      "sales-documents",
    ]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as JSON over HTTP, as a client that no type holds. */
export const sendRpc = sendRpcTo(rpcs);
