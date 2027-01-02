/** Printed documents as web pages, which a browser prints or saves as a PDF. */
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import type * as Template from "@thomasfosterau/effect-biz/templates/Template";
import * as Effect from "effect/Effect";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";

const options = {
  success: Schema.String.pipe(HttpApiSchema.asText({ contentType: "text/html; charset=utf-8" })),
  error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
};

/** A page for each document. */
export const PageGroup = HttpApiGroup.make("pages")
  .add(
    HttpApiEndpoint.get("invoice.page", "/invoices/:id/page", {
      ...options,
      params: { id: Invoice.InvoiceId },
    }),
    HttpApiEndpoint.get("purchase-order.page", "/purchase-orders/:id/page", {
      ...options,
      params: { id: PurchaseOrder.PurchaseOrderId },
    }),
  )
  .middleware(JsonApi.HttpContext);

const pageOf = (document: Template.AnyDocument) =>
  DocumentTemplates.DocumentTemplates.use((templates) => templates.render(document));

/** Each document is read as the caller, who has to be allowed to. */
export const invoicePage = (id: Invoice.InvoiceId) =>
  InvoiceDocuments.InvoiceDocuments.use((documents) => documents.invoice(id)).pipe(
    Effect.flatMap(pageOf),
    Authorization.withCallerPrincipal,
  );

/** The page of a purchase order. */
export const purchaseOrderPage = (id: PurchaseOrder.PurchaseOrderId) =>
  PurchaseOrderDocuments.PurchaseOrderDocuments.use((documents) => documents.get(id)).pipe(
    Effect.flatMap(pageOf),
    Authorization.withCallerPrincipal,
  );
