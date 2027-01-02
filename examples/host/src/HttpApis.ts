/** Every module's JSON:API groups in one API. */
import * as CatalogueHttpApi from "@thomasfosterau/effect-biz/catalogue/HttpApi";
import * as CrmHttpApi from "@thomasfosterau/effect-biz/crm/HttpApi";
import * as AssetsHttpApi from "@thomasfosterau/effect-biz/assets/HttpApi";
import * as ExchangeRatesHttpApi from "@thomasfosterau/effect-biz/exchange-rates/HttpApi";
import * as ConfiguratorHttpApi from "@thomasfosterau/effect-biz/configurator/HttpApi";
import * as DimensionsHttpApi from "@thomasfosterau/effect-biz/dimensions/HttpApi";
import * as ImportsHttpApi from "@thomasfosterau/effect-biz/imports/HttpApi";
import * as HrHttpApi from "@thomasfosterau/effect-biz/hr/HttpApi";
import * as LeaveHttpApi from "@thomasfosterau/effect-biz/hr/LeaveHttpApi";
import * as LeaveRequestHttpApi from "@thomasfosterau/effect-biz/hr/LeaveRequestHttpApi";
import * as InventoryHttpApi from "@thomasfosterau/effect-biz/inventory/HttpApi";
import * as InvoicingHttpApi from "@thomasfosterau/effect-biz/invoicing/HttpApi";
import * as ManufacturingHttpApi from "@thomasfosterau/effect-biz/manufacturing/HttpApi";
import * as LedgerHttpApi from "@thomasfosterau/effect-biz/ledger/HttpApi";
import * as PartyHttpApi from "@thomasfosterau/effect-biz/party/HttpApi";
import * as PayrollHttpApi from "@thomasfosterau/effect-biz/payroll/HttpApi";
import * as PaymentTermsHttpApi from "@thomasfosterau/effect-biz/payment-terms/HttpApi";
import * as TaxHttpApi from "@thomasfosterau/effect-biz/tax/HttpApi";
import * as BillsHttpApi from "@thomasfosterau/effect-biz/bills/HttpApi";
import * as PayablesHttpApi from "@thomasfosterau/effect-biz/payables/HttpApi";
import * as ReceivablesHttpApi from "@thomasfosterau/effect-biz/receivables/HttpApi";
import * as PurchasingHttpApi from "@thomasfosterau/effect-biz/purchasing/HttpApi";
import * as SalesHttpApi from "@thomasfosterau/effect-biz/sales/HttpApi";
import * as ServiceHttpApi from "@thomasfosterau/effect-biz/service/HttpApi";
import * as WebhooksHttpApi from "@thomasfosterau/effect-biz/webhooks/HttpApi";
import * as WorkflowHttpApi from "@thomasfosterau/effect-biz/workflow/HttpApi";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Layer from "effect/Layer";
import * as Pages from "./Pages.ts";

/** The host's API. A typed client is made from it alone, without the handlers. */
export const HostApi = HttpApi.make("host")
  .add(PartyHttpApi.PartyGroup)
  .add(CatalogueHttpApi.CatalogueGroup)
  .add(CatalogueHttpApi.SupplierProductGroup)
  .add(CatalogueHttpApi.PricingGroup)
  .add(CrmHttpApi.LeadGroup)
  .add(CrmHttpApi.LeadFormGroup)
  .add(CrmHttpApi.MarketingGroup)
  .add(CrmHttpApi.ActivityGroup)
  .add(CrmHttpApi.OpportunityGroup)
  .add(ServiceHttpApi.StaffGroup)
  .add(ServiceHttpApi.QueueGroup)
  .add(ServiceHttpApi.ResponseGroup)
  .add(ServiceHttpApi.TargetGroup)
  .add(ServiceHttpApi.ReportGroup)
  .add(ServiceHttpApi.CustomerGroup)
  .add(SalesHttpApi.QuotationGroup)
  .add(SalesHttpApi.OrderGroup)
  .add(SalesHttpApi.InvoicingGroup)
  .add(SalesHttpApi.ReturnGroup)
  .add(SalesHttpApi.ReportGroup)
  .add(SalesHttpApi.SalesDocumentGroup)
  .add(PurchasingHttpApi.RequisitionGroup)
  .add(PurchasingHttpApi.RequestGroup)
  .add(PurchasingHttpApi.OrderGroup)
  .add(PurchasingHttpApi.OrderDocumentGroup)
  .add(PurchasingHttpApi.ReceivingGroup)
  .add(PurchasingHttpApi.ReturnGroup)
  .add(PurchasingHttpApi.SuggestionGroup)
  .add(BillsHttpApi.BillGroup)
  .add(PayablesHttpApi.PayableGroup)
  .add(ReceivablesHttpApi.ReceivableGroup)
  .add(InventoryHttpApi.WarehouseGroup)
  .add(InventoryHttpApi.StockGroup)
  .add(InventoryHttpApi.ValuationGroup)
  .add(InventoryHttpApi.DocumentGroup)
  .add(InventoryHttpApi.ShipmentGroup)
  .add(InventoryHttpApi.PackingSlipGroup)
  .add(InventoryHttpApi.RuleGroup)
  .add(InventoryHttpApi.ReportGroup)
  .add(AssetsHttpApi.AssetGroup)
  .add(AssetsHttpApi.AcquisitionGroup)
  .add(AssetsHttpApi.AssetFileGroup)
  .add(LedgerHttpApi.LedgerGroup)
  .add(ExchangeRatesHttpApi.RateGroup)
  .add(ManufacturingHttpApi.RoutingGroup)
  .add(ManufacturingHttpApi.WorkCentreGroup)
  .add(ManufacturingHttpApi.WorkOrderGroup)
  .add(ManufacturingHttpApi.PlanningGroup)
  .add(ManufacturingHttpApi.ForecastGroup)
  .add(ManufacturingHttpApi.LotSizeGroup)
  .add(PaymentTermsHttpApi.TermsGroup)
  .add(TaxHttpApi.TaxGroup)
  .add(InvoicingHttpApi.InvoiceGroup)
  .add(InvoicingHttpApi.InvoiceDocumentGroup)
  .add(Pages.PageGroup)
  .add(ManufacturingHttpApi.BillGroup)
  .add(ConfiguratorHttpApi.ConfiguratorGroup)
  .add(HrHttpApi.HrGroup)
  .add(LeaveHttpApi.LeaveGroup)
  .add(LeaveRequestHttpApi.LeaveRequestGroup)
  .add(PayrollHttpApi.PayrollGroup)
  .add(DimensionsHttpApi.DimensionsGroup)
  .add(ImportsHttpApi.ImportsGroup)
  .add(WebhooksHttpApi.WebhooksGroup)
  .add(WorkflowHttpApi.ApprovalGroup)
  .add(WorkflowHttpApi.ProcessGroup)
  .annotate(OpenApi.Title, "effect-biz example host");

/** Each group's handlers. */
export const layerHandlers = Layer.mergeAll(
  HttpApiBuilder.group(HostApi, "parties", (handlers) =>
    handlers.handleAll(PartyHttpApi.partyHandlers),
  ),
  HttpApiBuilder.group(HostApi, "catalogue", (handlers) =>
    handlers.handleAll(CatalogueHttpApi.catalogueHandlers),
  ),
  HttpApiBuilder.group(HostApi, "supplier-products", (handlers) =>
    handlers.handleAll(CatalogueHttpApi.supplierProductHandlers),
  ),
  HttpApiBuilder.group(HostApi, "pricing", (handlers) =>
    handlers.handleAll(CatalogueHttpApi.pricingHandlers),
  ),
  HttpApiBuilder.group(HostApi, "leads", (handlers) => handlers.handleAll(CrmHttpApi.leadHandlers)),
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
  HttpApiBuilder.group(HostApi, "tickets", (handlers) =>
    handlers.handleAll(ServiceHttpApi.staffHandlers),
  ),
  HttpApiBuilder.group(HostApi, "canned-responses", (handlers) =>
    handlers.handleAll(ServiceHttpApi.responseHandlers),
  ),
  HttpApiBuilder.group(HostApi, "ticket-targets", (handlers) =>
    handlers.handleAll(ServiceHttpApi.targetHandlers),
  ),
  HttpApiBuilder.group(HostApi, "ticket-reports", (handlers) =>
    handlers.handleAll(ServiceHttpApi.reportHandlers),
  ),
  HttpApiBuilder.group(HostApi, "ticket-queues", (handlers) =>
    handlers.handleAll(ServiceHttpApi.queueHandlers),
  ),
  HttpApiBuilder.group(HostApi, "customer-tickets", (handlers) =>
    handlers.handleAll(ServiceHttpApi.customerHandlers),
  ),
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
  HttpApiBuilder.group(HostApi, "warehouses", (handlers) =>
    handlers.handleAll(InventoryHttpApi.warehouseHandlers),
  ),
  HttpApiBuilder.group(HostApi, "inventory", (handlers) =>
    handlers.handleAll(InventoryHttpApi.stockHandlers),
  ),
  HttpApiBuilder.group(HostApi, "stock-valuation", (handlers) =>
    handlers.handleAll(InventoryHttpApi.valuationHandlers),
  ),
  HttpApiBuilder.group(HostApi, "stock-documents", (handlers) =>
    handlers.handleAll(InventoryHttpApi.documentHandlers),
  ),
  HttpApiBuilder.group(HostApi, "shipments", (handlers) =>
    handlers.handleAll(InventoryHttpApi.shipmentHandlers),
  ),
  HttpApiBuilder.group(HostApi, "packing-slips", (handlers) =>
    handlers.handleAll(InventoryHttpApi.packingSlipHandlers),
  ),
  HttpApiBuilder.group(HostApi, "replenishment", (handlers) =>
    handlers.handleAll(InventoryHttpApi.ruleHandlers),
  ),
  HttpApiBuilder.group(HostApi, "stock-reports", (handlers) =>
    handlers.handleAll(InventoryHttpApi.reportHandlers),
  ),
  HttpApiBuilder.group(HostApi, "bills", (handlers) =>
    handlers.handleAll(BillsHttpApi.billHandlers),
  ),
  HttpApiBuilder.group(HostApi, "payables", (handlers) =>
    handlers.handleAll(PayablesHttpApi.payableHandlers),
  ),
  HttpApiBuilder.group(HostApi, "receivables", (handlers) =>
    handlers.handleAll(ReceivablesHttpApi.receivableHandlers),
  ),
  HttpApiBuilder.group(HostApi, "assets", (handlers) => handlers.handleAll(AssetsHttpApi.handlers)),
  HttpApiBuilder.group(HostApi, "asset-acquisitions", (handlers) =>
    handlers.handleAll(AssetsHttpApi.acquisitionHandlers),
  ),
  HttpApiBuilder.group(HostApi, "asset-files", (handlers) =>
    handlers.handleAll(AssetsHttpApi.fileHandlers),
  ),
  HttpApiBuilder.group(HostApi, "ledger", (handlers) =>
    handlers.handleAll(LedgerHttpApi.ledgerHandlers),
  ),
  HttpApiBuilder.group(HostApi, "exchange-rates", (handlers) =>
    handlers.handleAll(ExchangeRatesHttpApi.rateHandlers),
  ),
  HttpApiBuilder.group(HostApi, "routings", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.routingHandlers),
  ),
  HttpApiBuilder.group(HostApi, "work-centres", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.workCentreHandlers),
  ),
  HttpApiBuilder.group(HostApi, "work-orders", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.workOrderHandlers),
  ),
  HttpApiBuilder.group(HostApi, "planning-runs", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.planningHandlers),
  ),
  HttpApiBuilder.group(HostApi, "forecasts", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.forecastHandlers),
  ),
  HttpApiBuilder.group(HostApi, "lot-sizes", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.lotSizeHandlers),
  ),
  HttpApiBuilder.group(HostApi, "invoicing", (handlers) =>
    handlers.handleAll(InvoicingHttpApi.handlers),
  ),
  HttpApiBuilder.group(HostApi, "invoice-documents", (handlers) =>
    handlers.handleAll(InvoicingHttpApi.documentHandlers),
  ),
  HttpApiBuilder.group(HostApi, "pages", (handlers) =>
    handlers.handleAll({
      "invoice.page": ({ params }) => Pages.invoicePage(params.id),
      "purchase-order.page": ({ params }) => Pages.purchaseOrderPage(params.id),
      "quotation.page": ({ params }) => Pages.quotationPage(params.id),
      "sales-order.page": ({ params }) => Pages.salesOrderPage(params.id),
    }),
  ),
  HttpApiBuilder.group(HostApi, "manufacturing", (handlers) =>
    handlers.handleAll(ManufacturingHttpApi.handlers),
  ),
  HttpApiBuilder.group(HostApi, "configurator", (handlers) =>
    handlers.handleAll(ConfiguratorHttpApi.configuratorHandlers),
  ),
  HttpApiBuilder.group(HostApi, "tax", (handlers) => handlers.handleAll(TaxHttpApi.taxHandlers)),
  HttpApiBuilder.group(HostApi, "payment-terms", (handlers) =>
    handlers.handleAll(PaymentTermsHttpApi.termsHandlers),
  ),
  HttpApiBuilder.group(HostApi, "hr", (handlers) => handlers.handleAll(HrHttpApi.handlers)),
  HttpApiBuilder.group(HostApi, "leave", (handlers) => handlers.handleAll(LeaveHttpApi.handlers)),
  HttpApiBuilder.group(HostApi, "leave-requests", (handlers) =>
    handlers.handleAll(LeaveRequestHttpApi.handlers),
  ),
  HttpApiBuilder.group(HostApi, "payroll", (handlers) =>
    handlers.handleAll(PayrollHttpApi.payrollHandlers),
  ),
  HttpApiBuilder.group(HostApi, "dimensions", (handlers) =>
    handlers.handleAll(DimensionsHttpApi.dimensionsHandlers),
  ),
  HttpApiBuilder.group(HostApi, "imports", (handlers) =>
    handlers.handleAll(ImportsHttpApi.importsHandlers),
  ),
  HttpApiBuilder.group(HostApi, "webhooks", (handlers) =>
    handlers.handleAll(WebhooksHttpApi.webhooksHandlers),
  ),
  HttpApiBuilder.group(HostApi, "approvals", (handlers) =>
    handlers.handleAll(WorkflowHttpApi.approvalHandlers),
  ),
  HttpApiBuilder.group(HostApi, "processes", (handlers) =>
    handlers.handleAll(WorkflowHttpApi.processHandlers),
  ),
);
