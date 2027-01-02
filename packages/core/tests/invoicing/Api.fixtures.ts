import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import * as InvoicingHttpApi from "@thomasfosterau/effect-biz/invoicing/HttpApi";
import type * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import type * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import type * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as InvoicingRpc from "@thomasfosterau/effect-biz/invoicing/Rpc";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves invoices and credit notes. */
export const HostApi = HttpApi.make("host")
  .add(InvoicingHttpApi.InvoiceGroup)
  .add(InvoicingHttpApi.InvoiceDocumentGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

/** The services over both surfaces. */
export const hostOver = <A, E>(
  services: Layer.Layer<
    Invoices.Invoices | CreditNotes.CreditNotes | InvoiceDocuments.InvoiceDocuments | A,
    E
  >,
) =>
  Layer.mergeAll(
    Layer.merge(
      HttpApiBuilder.group(HostApi, "invoicing", (handlers) =>
        handlers.handleAll(InvoicingHttpApi.handlers),
      ),
      HttpApiBuilder.group(HostApi, "invoice-documents", (handlers) =>
        handlers.handleAll(InvoicingHttpApi.documentHandlers),
      ),
    ).pipe(HttpRouter.provideRequest(services)),
    InvoicingRpc.layer,
    InvoicingRpc.layerDocuments,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of invoicing. */
export const rpcs = InvoicingRpc.InvoiceRpcs.merge(InvoicingRpc.InvoiceDocumentRpcs);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["invoicing", "invoice-documents"]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);
