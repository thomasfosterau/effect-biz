/**
 * What happens after a command: the relay that hands each stored event to the
 * modules that follow it, and the durable workflows.
 */
import * as DocumentEvent from "@thomasfosterau/effect-biz/templates/DocumentEvent";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as AuditTrail from "@thomasfosterau/effect-biz/AuditTrail";
import * as AttributeEvent from "@thomasfosterau/effect-biz/catalogue/AttributeEvent";
import * as CategoryEvent from "@thomasfosterau/effect-biz/catalogue/CategoryEvent";
import * as DiscountRuleEvent from "@thomasfosterau/effect-biz/catalogue/DiscountRuleEvent";
import * as PriceListEvent from "@thomasfosterau/effect-biz/catalogue/PriceListEvent";
import * as PriceListItemEvent from "@thomasfosterau/effect-biz/catalogue/PriceListItemEvent";
import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
import * as SupplierProductEvent from "@thomasfosterau/effect-biz/catalogue/SupplierProductEvent";
import * as UnitEvent from "@thomasfosterau/effect-biz/catalogue/UnitEvent";
import * as ActivityEvent from "@thomasfosterau/effect-biz/crm/ActivityEvent";
import * as ConsentEvent from "@thomasfosterau/effect-biz/crm/ConsentEvent";
import * as LeadEvent from "@thomasfosterau/effect-biz/crm/LeadEvent";
import * as OpportunityEvent from "@thomasfosterau/effect-biz/crm/OpportunityEvent";
import * as PipelineEvent from "@thomasfosterau/effect-biz/crm/PipelineEvent";
import * as SegmentEvent from "@thomasfosterau/effect-biz/crm/SegmentEvent";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import * as DimensionDefaultsEvent from "@thomasfosterau/effect-biz/dimensions/DefaultsEvent";
import * as DimensionEvent from "@thomasfosterau/effect-biz/dimensions/DimensionEvent";
import * as DimensionSettingsEvent from "@thomasfosterau/effect-biz/dimensions/SettingsEvent";
import * as DimensionValueEvent from "@thomasfosterau/effect-biz/dimensions/DimensionValueEvent";
import * as ImportJobEvent from "@thomasfosterau/effect-biz/imports/ImportJobEvent";
import * as ImportMappingEvent from "@thomasfosterau/effect-biz/imports/ImportMappingEvent";
import * as DepartmentEvent from "@thomasfosterau/effect-biz/hr/DepartmentEvent";
import * as ChecklistEvent from "@thomasfosterau/effect-biz/hr/ChecklistEvent";
import * as ChecklistTemplateEvent from "@thomasfosterau/effect-biz/hr/ChecklistTemplateEvent";
import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
import * as EmploymentContractEvent from "@thomasfosterau/effect-biz/hr/EmploymentContractEvent";
import * as LeaveEntryEvent from "@thomasfosterau/effect-biz/hr/LeaveEntryEvent";
import * as LeaveTypeEvent from "@thomasfosterau/effect-biz/hr/LeaveTypeEvent";
import * as PersonalRecordEvent from "@thomasfosterau/effect-biz/hr/PersonalRecordEvent";
import * as PositionEvent from "@thomasfosterau/effect-biz/hr/PositionEvent";
import * as IncomingStockEvent from "@thomasfosterau/effect-biz/inventory/IncomingStockEvent";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as InvoiceSalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import * as LocationEvent from "@thomasfosterau/effect-biz/inventory/LocationEvent";
import * as LotEvent from "@thomasfosterau/effect-biz/inventory/LotEvent";
import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
import * as ReservationEvent from "@thomasfosterau/effect-biz/inventory/ReservationEvent";
import * as SettingsEvent from "@thomasfosterau/effect-biz/inventory/SettingsEvent";
import * as ShipmentEvent from "@thomasfosterau/effect-biz/inventory/ShipmentEvent";
import * as StockAdjustmentEvent from "@thomasfosterau/effect-biz/inventory/StockAdjustmentEvent";
import * as StockEvent from "@thomasfosterau/effect-biz/inventory/StockEvent";
import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as StockTransferEvent from "@thomasfosterau/effect-biz/inventory/StockTransferEvent";
import * as StocktakeEvent from "@thomasfosterau/effect-biz/inventory/StocktakeEvent";
import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
import * as WarehouseEvent from "@thomasfosterau/effect-biz/inventory/WarehouseEvent";
import * as RateEntryEvent from "@thomasfosterau/effect-biz/exchange-rates/RateEntryEvent";
import * as CreditNoteEvent from "@thomasfosterau/effect-biz/invoicing/CreditNoteEvent";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import * as BillOfMaterialsEvent from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterialsEvent";
import * as ForecastEvent from "@thomasfosterau/effect-biz/manufacturing/ForecastEvent";
import * as LotSizeEvent from "@thomasfosterau/effect-biz/manufacturing/LotSizeEvent";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import * as WorkOrderLedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
import * as RoutingEvent from "@thomasfosterau/effect-biz/manufacturing/RoutingEvent";
import * as WorkCentreEvent from "@thomasfosterau/effect-biz/manufacturing/WorkCentreEvent";
import * as WorkOrderEvent from "@thomasfosterau/effect-biz/manufacturing/WorkOrderEvent";
import * as AccountEvent from "@thomasfosterau/effect-biz/ledger/AccountEvent";
import * as AccountMappingEvent from "@thomasfosterau/effect-biz/ledger/AccountMappingEvent";
import * as JournalEvent from "@thomasfosterau/effect-biz/ledger/JournalEvent";
import * as PeriodEvent from "@thomasfosterau/effect-biz/ledger/PeriodEvent";
import * as PaymentTermEvent from "@thomasfosterau/effect-biz/payment-terms/PaymentTermEvent";
import * as TaxSettingsEvent from "@thomasfosterau/effect-biz/tax/SettingsEvent";
import * as TaxCodeEvent from "@thomasfosterau/effect-biz/tax/TaxCodeEvent";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as ProfileEvent from "@thomasfosterau/effect-biz/party/ProfileEvent";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as ClearingEvent from "@thomasfosterau/effect-biz/bills/ClearingEvent";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import * as BillSettingsEvent from "@thomasfosterau/effect-biz/bills/SettingsEvent";
import * as PaymentLedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";
import * as PayableEvent from "@thomasfosterau/effect-biz/payables/PayableEvent";
import * as PaymentBatchEvent from "@thomasfosterau/effect-biz/payables/PaymentBatchEvent";
import * as PayeeAccountEvent from "@thomasfosterau/effect-biz/payables/PayeeAccountEvent";
import * as AllocationEvent from "@thomasfosterau/effect-biz/receivables/AllocationEvent";
import * as CustomerPaymentEvent from "@thomasfosterau/effect-biz/receivables/CustomerPaymentEvent";
import * as ReceiptLedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as ReceivableEvent from "@thomasfosterau/effect-biz/receivables/ReceivableEvent";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseRequisitionEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionEvent";
import * as RequestForQuotationEvent from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationEvent";
import * as SuggestionEvent from "@thomasfosterau/effect-biz/purchasing/SuggestionEvent";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as SalesReturnEvent from "@thomasfosterau/effect-biz/sales/SalesReturnEvent";
import * as CannedResponseEvent from "@thomasfosterau/effect-biz/service/CannedResponseEvent";
import * as QueueEvent from "@thomasfosterau/effect-biz/service/QueueEvent";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as TicketTargetsEvent from "@thomasfosterau/effect-biz/service/TicketTargetsEvent";
import * as TicketRoutingEvent from "@thomasfosterau/effect-biz/service/TicketRoutingEvent";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import * as WebhookEndpointEvent from "@thomasfosterau/effect-biz/webhooks/WebhookEndpointEvent";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as AudienceSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/AudienceSubscriber";
import * as SupplierProductSubscriber from "@thomasfosterau/effect-biz-orm/catalogue/SupplierProductSubscriber";
import * as ActivitySubscriber from "@thomasfosterau/effect-biz-orm/crm/ActivitySubscriber";
import * as ConsentSubscriber from "@thomasfosterau/effect-biz-orm/crm/ConsentSubscriber";
import * as LeadSubscriber from "@thomasfosterau/effect-biz-orm/crm/LeadSubscriber";
import * as OpportunitySubscriber from "@thomasfosterau/effect-biz-orm/crm/OpportunitySubscriber";
import * as SegmentSubscriber from "@thomasfosterau/effect-biz-orm/crm/SegmentSubscriber";
import * as HrSubscriber from "@thomasfosterau/effect-biz-orm/hr/HrSubscriber";
import * as InventorySubscriber from "@thomasfosterau/effect-biz-orm/inventory/InventorySubscriber";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
import * as InvoicingSubscriber from "@thomasfosterau/effect-biz-orm/invoicing/InvoicingSubscriber";
import * as BillsInventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";
import * as BillsSubscriber from "@thomasfosterau/effect-biz-orm/bills/BillsSubscriber";
import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
import * as PlanningPurchasingLink from "@thomasfosterau/effect-biz-orm/manufacturing/PurchasingLink";
import * as PlanningRunner from "@thomasfosterau/effect-biz-orm/manufacturing/PlanningRunner";
import * as PayablesPurchasingLink from "@thomasfosterau/effect-biz-orm/payables/PurchasingLink";
import * as PayablesSubscriber from "@thomasfosterau/effect-biz-orm/payables/PayablesSubscriber";
import * as InvoicingLink from "@thomasfosterau/effect-biz-orm/receivables/InvoicingLink";
import * as ReceivablesSubscriber from "@thomasfosterau/effect-biz-orm/receivables/ReceivablesSubscriber";
import * as DropshipSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/DropshipSubscriber";
import * as PurchasingSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingSubscriber";
import * as SalesSubscriber from "@thomasfosterau/effect-biz-orm/sales/SalesSubscriber";
import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";
import * as ApprovalWorkflow from "@thomasfosterau/effect-biz-orm/workflow/ApprovalWorkflow";
import * as Engine from "@thomasfosterau/effect-biz-orm/workflow/Engine";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Webhooks from "./Webhooks.ts";

/** What the audit trail keeps: everything that happens to the records of every module. */
const trailed = Array.flatten([
  AttributeEvent.auditTrail,
  CategoryEvent.auditTrail,
  DiscountRuleEvent.auditTrail,
  PriceListEvent.auditTrail,
  PriceListItemEvent.auditTrail,
  ProductEvent.auditTrail,
  SupplierProductEvent.auditTrail,
  UnitEvent.auditTrail,
  ActivityEvent.auditTrail,
  ConsentEvent.auditTrail,
  LeadEvent.auditTrail,
  OpportunityEvent.auditTrail,
  PipelineEvent.auditTrail,
  SegmentEvent.auditTrail,
  AssetEvent.auditTrail,
  DepartmentEvent.auditTrail,
  EmployeeEvent.auditTrail,
  EmploymentContractEvent.auditTrail,
  ChecklistEvent.auditTrail,
  ChecklistTemplateEvent.auditTrail,
  LeaveEntryEvent.auditTrail,
  LeaveTypeEvent.auditTrail,
  PersonalRecordEvent.auditTrail,
  PositionEvent.auditTrail,
  IncomingStockEvent.auditTrail,
  LocationEvent.auditTrail,
  LotEvent.auditTrail,
  RateEntryEvent.auditTrail,
  ReplenishmentEvent.auditTrail,
  ReservationEvent.auditTrail,
  SettingsEvent.auditTrail,
  ShipmentEvent.auditTrail,
  StockAdjustmentEvent.auditTrail,
  StockEvent.auditTrail,
  StockReceiptEvent.auditTrail,
  StockTransferEvent.auditTrail,
  StocktakeEvent.auditTrail,
  ValuationEvent.auditTrail,
  WarehouseEvent.auditTrail,
  InvoiceEvent.auditTrail,
  BillOfMaterialsEvent.auditTrail,
  CreditNoteEvent.auditTrail,
  RoutingEvent.auditTrail,
  WorkCentreEvent.auditTrail,
  WorkOrderEvent.auditTrail,
  PlanningRunEvent.auditTrail,
  ForecastEvent.auditTrail,
  LotSizeEvent.auditTrail,
  AccountEvent.auditTrail,
  AccountMappingEvent.auditTrail,
  JournalEvent.auditTrail,
  PeriodEvent.auditTrail,
  DimensionEvent.auditTrail,
  DimensionValueEvent.auditTrail,
  DimensionSettingsEvent.auditTrail,
  DimensionDefaultsEvent.auditTrail,
  ImportJobEvent.auditTrail,
  ImportMappingEvent.auditTrail,
  PartyEvent.auditTrail,
  PaymentTermEvent.auditTrail,
  TaxCodeEvent.auditTrail,
  TaxSettingsEvent.auditTrail,
  ProfileEvent.auditTrail,
  BillEvent.auditTrail,
  ClearingEvent.auditTrail,
  BillSettingsEvent.auditTrail,
  PayableEvent.auditTrail,
  PayeeAccountEvent.auditTrail,
  PaymentBatchEvent.auditTrail,
  ReceivableEvent.auditTrail,
  AllocationEvent.auditTrail,
  CustomerPaymentEvent.auditTrail,
  PurchaseOrderEvent.auditTrail,
  PurchaseRequisitionEvent.auditTrail,
  RequestForQuotationEvent.auditTrail,
  SuggestionEvent.auditTrail,
  QuotationEvent.auditTrail,
  SalesOrderEvent.auditTrail,
  SalesReturnEvent.auditTrail,
  TicketEvent.auditTrail,
  QueueEvent.auditTrail,
  CannedResponseEvent.auditTrail,
  TicketRoutingEvent.auditTrail,
  TicketTargetsEvent.auditTrail,
  WebhookEndpointEvent.auditTrail,
  ApprovalEvent.auditTrail,
  Attachments.auditTrail,
  DocumentEvent.auditTrail,
]);

/** Keeps the trail. A file on a ticket's message is in the ticket's trail too. */
const auditTrail = Effect.flatMap(TicketSubscriber.attachmentTrail, (ofTickets) =>
  AuditTrail.subscriber([...trailed, ...ofTickets]),
);

const own = Effect.all(
  [
    // Parties that were merged: whatever named one names the survivor.
    AudienceSubscriber.repointMerged,
    SupplierProductSubscriber.repointMerged,
    ActivitySubscriber.repointMerged,
    ConsentSubscriber.absorbMerged,
    LeadSubscriber.repointMerged,
    OpportunitySubscriber.repointMerged,
    SegmentSubscriber.repointMerged,
    TicketSubscriber.repointMerged,
    SalesSubscriber.repointMerged,
    PurchasingSubscriber.repointMerged,
    InvoicingSubscriber.repointMerged,
    BillsSubscriber.repointMerged,
    PayablesSubscriber.repointMerged,
    HrSubscriber.repointMerged,
    ReceivablesSubscriber.repointMerged,
    // Who starts and leaves gets the checklists for it.
    HrSubscriber.followEmployees,
    // Each new ticket, to its queue.
    TicketSubscriber.routeOpened,
    // Which were answered in time and how they were rated, for the reports.
    TicketReports.projectTargets,
    TicketReports.projectRatings,
    // From lead to invoice.
    ActivitySubscriber.followConverted,
    OpportunitySubscriber.noteActivities,
    OpportunitySubscriber.winAccepted,
    SalesSubscriber.requestInvoices,
    SalesSubscriber.refreshProducts,
    SalesReports.projectBookings,
    // Each request becomes a draft, which staff issue: `issueInvoices` and
    // `issueCreditNotes` would do that for them.
    InvoiceSalesLink.raiseInvoices,
    InvoiceSalesLink.reportInvoices,
    InvoiceSalesLink.creditReturns,
    // From requisition to payment.
    PurchasingSubscriber.applyDecisions,
    BillsSubscriber.applyDecisions,
    BillsSubscriber.recordOrders,
    BillsLink.followBills,
    PayablesPurchasingLink.recordPayments,
    PayablesSubscriber.applyDecisions,
    InvoicingLink.followInvoices,
    InvoicingLink.tellInvoices,
    PurchasingSubscriber.recordLastPrices,
    SupplierProductSubscriber.archiveDiscontinued,
    DropshipSubscriber.requestDropships,
    DropshipSubscriber.shipDropships,
    // Orders and stock.
    InventorySubscriber.applyDecisions,
    InventorySubscriber.evaluateRules,
    SalesLink.reserveOrders,
    SalesLink.recordFulfilment,
    SalesLink.recordDeliveries,
    SalesLink.receiveReturns,
    PurchasingLink.expectOrders,
    PurchasingLink.recordReceipts,
    PurchasingLink.requestPurchases,
    // A plan that is applied has the last word on what it is to buy.
    PlanningPurchasingLink.requestPurchases,
    // What stock is worth, and what work orders, invoices, customers' payments and bills come to,
    // to the ledger.
    LedgerLink.postValuations,
    WorkOrderLedgerLink.postCosts,
    InvoiceLedgerLink.postInvoices,
    // What moved, for the reports.
    StockReports.projectMovements,
    ReceiptLedgerLink.postPayments,
    BillsInventoryLink.clearReceipts,
    BillLedgerLink.postBills,
    // What the payables of each kind of document were posted to.
    PaymentLedgerLink.postPayments({ Bill: BillLedgerLink.purposes.payable }),
    // What the tenant's own systems are told.
    Webhooks.route,
    auditTrail,
  ],
  { concurrency: 1 },
);

const subscribers = Effect.map(
  Effect.all([own, ApprovalWorkflow.subscribers], { concurrency: 1 }),
  Array.flatten,
);

/** The relay, the sender of webhooks and the workflows, running for as long as the layer's scope is open. */
export const layer = (options: Dispatcher.Options = {}) =>
  Layer.mergeAll(
    Dispatcher.layer(subscribers, options),
    Webhooks.layerSender({
      ...(options.pollInterval !== undefined && { pollInterval: options.pollInterval }),
    }),
    ApprovalWorkflow.layer,
    // Start `PlanningWorkflow.Plan` from a scheduler of your own, each night for each warehouse.
    PlanningRunner.layer,
  ).pipe(Layer.provide(Engine.layer()));
