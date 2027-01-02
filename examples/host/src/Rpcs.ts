/** Every module's RPCs in one group: the same handlers as over HTTP. */
import * as CatalogueRpc from "@thomasfosterau/effect-biz/catalogue/Rpc";
import * as CrmRpc from "@thomasfosterau/effect-biz/crm/Rpc";
import * as AssetsRpc from "@thomasfosterau/effect-biz/assets/Rpc";
import * as ExchangeRatesRpc from "@thomasfosterau/effect-biz/exchange-rates/Rpc";
import * as ConfiguratorRpc from "@thomasfosterau/effect-biz/configurator/Rpc";
import * as DimensionsRpc from "@thomasfosterau/effect-biz/dimensions/Rpc";
import * as ImportsRpc from "@thomasfosterau/effect-biz/imports/Rpc";
import * as LeaveRequestRpc from "@thomasfosterau/effect-biz/hr/LeaveRequestRpc";
import * as LeaveRpc from "@thomasfosterau/effect-biz/hr/LeaveRpc";
import * as HrRpc from "@thomasfosterau/effect-biz/hr/Rpc";
import * as InventoryRpc from "@thomasfosterau/effect-biz/inventory/Rpc";
import * as InvoicingRpc from "@thomasfosterau/effect-biz/invoicing/Rpc";
import * as ManufacturingRpc from "@thomasfosterau/effect-biz/manufacturing/Rpc";
import * as LedgerRpc from "@thomasfosterau/effect-biz/ledger/Rpc";
import * as PartyRpc from "@thomasfosterau/effect-biz/party/Rpc";
import * as PayrollRpc from "@thomasfosterau/effect-biz/payroll/Rpc";
import * as PaymentTermsRpc from "@thomasfosterau/effect-biz/payment-terms/Rpc";
import * as TaxRpc from "@thomasfosterau/effect-biz/tax/Rpc";
import * as BillsRpc from "@thomasfosterau/effect-biz/bills/Rpc";
import * as PayablesRpc from "@thomasfosterau/effect-biz/payables/Rpc";
import * as ReceivablesRpc from "@thomasfosterau/effect-biz/receivables/Rpc";
import * as PurchasingRpc from "@thomasfosterau/effect-biz/purchasing/Rpc";
import * as SalesRpc from "@thomasfosterau/effect-biz/sales/Rpc";
import * as ServiceRpc from "@thomasfosterau/effect-biz/service/Rpc";
import * as WebhooksRpc from "@thomasfosterau/effect-biz/webhooks/Rpc";
import * as WorkflowRpc from "@thomasfosterau/effect-biz/workflow/Rpc";
import * as Layer from "effect/Layer";

/** The host's RPCs. A typed client is made from the group alone. */
export const HostRpcs = PartyRpc.PartyRpcs.merge(
  CatalogueRpc.CatalogueRpcs,
  CatalogueRpc.SupplierProductRpcs,
  CatalogueRpc.PricingRpcs,
  CrmRpc.LeadRpcs,
  CrmRpc.LeadFormRpcs,
  CrmRpc.MarketingRpcs,
  CrmRpc.ActivityRpcs,
  CrmRpc.OpportunityRpcs,
  ServiceRpc.StaffRpcs,
  ServiceRpc.QueueRpcs,
  ServiceRpc.ResponseRpcs,
  ServiceRpc.TargetRpcs,
  ServiceRpc.ReportRpcs,
  ServiceRpc.CustomerRpcs,
  SalesRpc.QuotationRpcs,
  SalesRpc.OrderRpcs,
  SalesRpc.InvoicingRpcs,
  SalesRpc.ReturnRpcs,
  SalesRpc.ReportRpcs,
  SalesRpc.SalesDocumentRpcs,
  PurchasingRpc.RequisitionRpcs,
  PurchasingRpc.RequestRpcs,
  PurchasingRpc.OrderRpcs,
  PurchasingRpc.OrderDocumentRpcs,
  PurchasingRpc.ReceivingRpcs,
  PurchasingRpc.ReturnRpcs,
  PurchasingRpc.SuggestionRpcs,
  BillsRpc.BillRpcs,
  PayablesRpc.PayableRpcs,
  ReceivablesRpc.ReceivableRpcs,
  InventoryRpc.WarehouseRpcs,
  InventoryRpc.StockRpcs,
  InventoryRpc.ValuationRpcs,
  InventoryRpc.DocumentRpcs,
  InventoryRpc.ShipmentRpcs,
  InventoryRpc.PackingSlipRpcs,
  InventoryRpc.RuleRpcs,
  InventoryRpc.ReportRpcs,
  AssetsRpc.AssetRpcs,
  AssetsRpc.AcquisitionRpcs,
  AssetsRpc.AssetFileRpcs,
  LedgerRpc.LedgerRpcs,
  ExchangeRatesRpc.RateRpcs,
  ManufacturingRpc.RoutingRpcs,
  ManufacturingRpc.WorkCentreRpcs,
  ManufacturingRpc.WorkOrderRpcs,
  ManufacturingRpc.PlanningRpcs,
  ManufacturingRpc.ForecastRpcs,
  ManufacturingRpc.LotSizeRpcs,
  PaymentTermsRpc.TermsRpcs,
  TaxRpc.TaxRpcs,
  InvoicingRpc.InvoiceRpcs,
  InvoicingRpc.InvoiceDocumentRpcs,
  ManufacturingRpc.BillRpcs,
  ConfiguratorRpc.ConfiguratorRpcs,
  HrRpc.HrRpcs,
  LeaveRpc.LeaveRpcs,
  LeaveRequestRpc.LeaveRequestRpcs,
  PayrollRpc.PayrollRpcs,
  DimensionsRpc.DimensionsRpcs,
  ImportsRpc.ImportsRpcs,
  WebhooksRpc.WebhooksRpcs,
  WorkflowRpc.ApprovalRpcs,
  WorkflowRpc.ProcessRpcs,
);

/** Each group's handlers. */
export const layerHandlers = Layer.mergeAll(
  PartyRpc.layer,
  CatalogueRpc.layerCatalogue,
  CatalogueRpc.layerSupplierProducts,
  CatalogueRpc.layerPricing,
  CrmRpc.layerLeads,
  CrmRpc.layerLeadForm,
  CrmRpc.layerMarketing,
  CrmRpc.layerActivities,
  CrmRpc.layerOpportunities,
  ServiceRpc.layerStaff,
  ServiceRpc.layerQueues,
  ServiceRpc.layerResponses,
  ServiceRpc.layerTargets,
  ServiceRpc.layerReports,
  ServiceRpc.layerCustomer,
  SalesRpc.layerQuotations,
  SalesRpc.layerOrders,
  SalesRpc.layerInvoicing,
  SalesRpc.layerReturns,
  SalesRpc.layerReports,
  SalesRpc.layerDocuments,
  PurchasingRpc.layerRequisitions,
  PurchasingRpc.layerRequests,
  PurchasingRpc.layerOrders,
  PurchasingRpc.layerOrderDocuments,
  PurchasingRpc.layerReceiving,
  PurchasingRpc.layerReturns,
  PurchasingRpc.layerSuggestions,
  BillsRpc.layer,
  PayablesRpc.layer,
  ReceivablesRpc.layer,
  InventoryRpc.layerWarehouse,
  InventoryRpc.layerStock,
  InventoryRpc.layerValuation,
  InventoryRpc.layerDocument,
  InventoryRpc.layerShipment,
  InventoryRpc.layerPackingSlip,
  InventoryRpc.layerRule,
  InventoryRpc.layerReport,
  AssetsRpc.layer,
  AssetsRpc.layerAcquisitions,
  AssetsRpc.layerFiles,
  LedgerRpc.layer,
  ExchangeRatesRpc.layer,
  ManufacturingRpc.layerRoutings,
  ManufacturingRpc.layerWorkCentres,
  ManufacturingRpc.layerWorkOrders,
  ManufacturingRpc.layerPlanning,
  ManufacturingRpc.layerForecasts,
  ManufacturingRpc.layerLotSizes,
  PaymentTermsRpc.layer,
  TaxRpc.layer,
  InvoicingRpc.layer,
  InvoicingRpc.layerDocuments,
  ManufacturingRpc.layer,
  ConfiguratorRpc.layer,
  HrRpc.layer,
  LeaveRpc.layer,
  LeaveRequestRpc.layer,
  PayrollRpc.layer,
  DimensionsRpc.layer,
  ImportsRpc.layer,
  WebhooksRpc.layer,
  WorkflowRpc.layer,
  WorkflowRpc.processLayer,
);
