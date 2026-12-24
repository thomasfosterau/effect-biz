/**
 * Every module's services over one database. Each layer names what it needs,
 * so the compiler says what is missing; this file is the answer.
 */
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as CatalogueSql from "@thomasfosterau/effect-biz/catalogue/Sql";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as CrmSql from "@thomasfosterau/effect-biz/crm/Sql";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as CatalogueLink from "@thomasfosterau/effect-biz/inventory/CatalogueLink";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as SalesLink from "@thomasfosterau/effect-biz/inventory/SalesLink";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as InventorySql from "@thomasfosterau/effect-biz/inventory/Sql";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as LedgerSql from "@thomasfosterau/effect-biz/ledger/Sql";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as PurchasingSql from "@thomasfosterau/effect-biz/purchasing/Sql";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as CustomerOrders from "@thomasfosterau/effect-biz/sales/CustomerOrders";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";
import * as SalesSql from "@thomasfosterau/effect-biz/sales/Sql";
import * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as ServiceSql from "@thomasfosterau/effect-biz/service/Sql";
import * as TicketTimeline from "@thomasfosterau/effect-biz/service/TicketTimeline";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as SqlAttachments from "@thomasfosterau/effect-biz/sql/SqlAttachments";
import * as SqlAuditTrail from "@thomasfosterau/effect-biz/sql/SqlAuditTrail";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as WorkflowSql from "@thomasfosterau/effect-biz/workflow/Sql";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Access from "./Access.ts";
import * as Database from "./Database.ts";
import * as SalesApprovals from "./SalesApprovals.ts";

/** Where everything is kept. */
const stores = Layer.mergeAll(
  SqlOutbox.layer(),
  SqlAttachments.layer,
  SqlAuditTrail.layer,
  SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer)),
  PartySql.layer,
  CatalogueSql.layer,
  CrmSql.layer,
  ServiceSql.layer,
  WorkflowSql.layer,
  SalesSql.layer,
  PurchasingSql.layer,
  InventorySql.layer,
  LedgerSql.layer,
).pipe(Layer.provideMerge(Database.layerMigrated));

const rate = (from: string, to: string, value: string) =>
  new ExchangeRate.ExchangeRate({
    from: Currency.make(from),
    to: Currency.make(to),
    rate: new Rate.Rate({ value: Decimal.make(value) }),
    on: CalendarDate.CalendarDate.make("2020-01-01"),
    source: "example",
  });

/** What an application decides for the modules, or answers them with. */
const answers = Layer.mergeAll(
  Localisation.layerDefault,
  Extension.layerEmpty,
  ExchangeRate.layer([rate("AUD", "NZD", "1.1"), rate("NZD", "AUD", "0.9")]),
  LeadScoring.layer([]),
  OrgChart.layerEmpty,
  // Tracking numbers are written down: give it your carriers to ask them for rates and labels.
  Carriers.layerNone,
  // No module keeps what customers owe or tax yet.
  CreditExposure.layerNone,
  TaxEstimates.layerNone,
  Layer.effect(
    SalesSettings.SalesSettings,
    Effect.map(SalesSettings.SalesSettings, (settings) => ({
      ...settings,
      largestDiscount: Option.some(new Percentage.Percentage({ value: Decimal.make("20") })),
    })),
  ),
);

/** What every module's services are built on. */
const foundation = Layer.mergeAll(
  Access.layerRequestContext,
  Access.layerAuthorizer,
  // Files are lost when the host stops: give it a bucket or a folder instead.
  Attachments.layer().pipe(Layer.provide(BlobStore.layerMemory)),
  // What other modules ask of stock, and what inventory asks of sales.
  CatalogueLink.layerUsage,
  CatalogueLink.layerCosts,
  SalesLink.layerShippingAddresses,
  // What segments ask of sales.
  CustomerOrders.layerLastOrders,
).pipe(
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(stores),
  Layer.provideMerge(Layer.merge(Id.layer, answers)),
);

/** The services other modules' services call. */
const shared = Layer.mergeAll(
  Parties.layer,
  Profiles.layer,
  Kits.layer,
  Pricing.layer({ rounding: "half-from-zero" }),
  SupplierProducts.layer,
  Approvals.layer,
);

/** Every service, over a `SqlClient`, a `Dialect` and a `Directory`. */
export const layer = Layer.mergeAll(
  Units.layer,
  Categories.layer,
  Attributes.layer,
  Products.layer,
  PriceLists.layer,
  PriceListItems.layer,
  DiscountRules.layer,
  Consents.layer,
  Segments.layer,
  Activities.layer,
  Timeline.layer(Effect.all([TicketTimeline.source], { concurrency: 1 })),
  Pipelines.layer,
  Opportunities.layer.pipe(Layer.provideMerge(Leads.layer)),
  Tickets.layer,
  CustomerTickets.layer(),
  ApprovalPolicies.layer,
  Delegations.layer,
  Quotations.layer,
  SalesOrders.layer,
  Invoicing.layer,
  SalesReturns.layer,
  PurchaseRequisitions.layer,
  RequestsForQuotation.layer,
  PurchaseOrders.layer,
  Receiving.layer,
  Replenishment.layer,
  Warehouses.layer,
  Locations.layer,
  InventorySettings.layer,
  Stock.layer,
  Lots.layer,
  Reservations.layer,
  Arrivals.layer,
  Valuations.layer,
  Receipts.layer,
  Transfers.layer,
  Adjustments.layer,
  Stocktakes.layer,
  Shipments.layer,
  ReplenishmentRules.layer,
  Accounts.layer,
  Journals.layer,
  Balances.layer,
).pipe(
  Layer.provideMerge(SalesApprovals.layer),
  Layer.provideMerge(shared),
  Layer.provideMerge(foundation),
);
