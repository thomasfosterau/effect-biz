/**
 * Every module's services over one database. Each layer names what it needs,
 * so the compiler says what is missing; this file is the answer.
 */
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Document from "@thomasfosterau/effect-biz/Document";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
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
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as OrgChart from "@thomasfosterau/effect-biz-orm/hr/OrgChart";
import * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";
import * as ExchangeRates from "@thomasfosterau/effect-biz-orm/exchange-rates/ExchangeRates";
import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as CatalogueLink from "@thomasfosterau/effect-biz-orm/inventory/CatalogueLink";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as SqlStockReports from "@thomasfosterau/effect-biz-orm/inventory/StockReports";
import * as Invoicing from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as AccountMappings from "@thomasfosterau/effect-biz-orm/ledger/AccountMappings";
import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";
import * as PaymentTerms from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";
import * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as TicketTimeline from "@thomasfosterau/effect-biz-orm/service/TicketTimeline";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as CustomerOrders from "@thomasfosterau/effect-biz/sales/CustomerOrders";
import * as SalesInvoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";
import * as SalesSql from "@thomasfosterau/effect-biz/sales/Sql";
import * as SqlAttachments from "@thomasfosterau/effect-biz/sql/SqlAttachments";
import * as SqlAuditTrail from "@thomasfosterau/effect-biz/sql/SqlAuditTrail";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SalesTax from "@thomasfosterau/effect-biz/tax/SalesTax";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as BillsInventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";
import * as Bills from "@thomasfosterau/effect-biz-orm/bills/Bills";
import * as Payables from "@thomasfosterau/effect-biz-orm/payables/Payables";
import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as WorkflowSql from "@thomasfosterau/effect-biz/workflow/Sql";
import * as Array from "effect/Array";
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
  WorkflowSql.layer,
  SalesSql.layer,
).pipe(Layer.provideMerge(Database.layerMigrated));

/** What an application decides for the modules, or answers them with. */
const answers = Layer.mergeAll(
  Localisation.layerDefault,
  // Documents have no logo or address of yours: look them up here.
  Document.layerUnbranded,
  Extension.layerEmpty,
  // Rates are entered by hand: give it a source to import them from.
  RateSource.layerNone,
  LeadScoring.layer([]),
  // Tracking numbers are written down: give it your carriers to ask them for rates and labels.
  Carriers.layerNone,
  // No module keeps what customers owe yet.
  CreditExposure.layerNone,
  // What the modules that post to the ledger need accounts for.
  PostingNeeds.layer(
    Array.flatten([
      LedgerLink.needs,
      InvoiceLedgerLink.needs,
      BillLedgerLink.needs,
      TaxAccounts.needs,
    ]),
  ),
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
  // Files are lost when the host stops: give it a bucket or a folder instead.
  Attachments.layer().pipe(Layer.provide(BlobStore.layerMemory)),
  // What other modules ask of stock, and what inventory asks of sales.
  CatalogueLink.layerUsage,
  CatalogueLink.layerCosts,
  SalesLink.layerShippingAddresses,
  // What segments ask of sales.
  CustomerOrders.layerLastOrders,
  // No period closes on what the subscribers that post to the ledger have not posted yet.
  Layer.unwrap(
    Effect.map(
      Effect.all([LedgerLink.poster, BillsInventoryLink.poster, BillLedgerLink.poster], {
        concurrency: 1,
      }),
      (posters) => WaitingPostings.layer([...posters, InvoiceLedgerLink.poster]),
    ),
  ),
).pipe(
  // What pricing, stock and the ledger convert at.
  Layer.provideMerge(ExchangeRates.layer),
  Layer.provideMerge(Layer.merge(Access.layerAuthorizer, EventRecorder.layer)),
  Layer.provideMerge(stores),
  Layer.provideMerge(Layer.merge(Id.layer, answers)),
);

/** The services other modules' services call. */
const shared = Layer.mergeAll(
  PaymentTerms.layer,
  Parties.layer,
  // What tax quotations and orders show: by each company's own codes, and its customers' treatment.
  SalesTax.layer.pipe(
    Layer.provideMerge(Taxes.layer.pipe(Layer.provideMerge(Tax.layer))),
    Layer.provideMerge(Profiles.layer),
  ),
  Kits.layer,
  Pricing.layer({ rounding: "half-from-zero" }),
  SupplierProducts.layer,
  // Approvals ask the chart of employees who somebody's manager is.
  Approvals.layer.pipe(Layer.provide(OrgChart.layer)),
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
  Crm.layer,
  Crm.layerTimeline(Effect.all([TicketTimeline.source], { concurrency: 1 })),
  Service.layer(),
  ApprovalPolicies.layer,
  Delegations.layer,
  Quotations.layer,
  SalesOrders.layer,
  SalesInvoicing.layer,
  SalesReturns.layer,
  // Bills read the orders that they are for.
  Layer.mergeAll(
    Bills.layer,
    PurchaseOrderDocuments.layer.pipe(Layer.provide(PurchasingLink.layerDeliveryPlaces)),
  ).pipe(Layer.provideMerge(Purchasing.layer)),
  StockReports.layer.pipe(Layer.provideMerge(SqlStockReports.layer)),
  Payables.layer,
  // Slips do not say which order they are for: look up its number here.
  PackingSlipDocuments.layer.pipe(
    Layer.provide(PackingSlipDocuments.layerNoOrders),
    Layer.provideMerge(Inventory.layer),
  ),
  // To give a company its own templates, answer `CompanyTemplates` here.
  DocumentTemplates.layer().pipe(Layer.provide(DocumentTemplates.layerNoCompanyTemplates)),
  Manufacturing.layer,
  Hr.layer,
  // No invoice is issued that the ledger would not take.
  InvoiceDocuments.layer.pipe(
    Layer.provideMerge(Invoicing.layer),
    Layer.provide(InvoiceLedgerLink.layerPostings),
    Layer.provideMerge(AccountMappings.layer.pipe(Layer.provideMerge(Ledger.layer))),
  ),
).pipe(
  Layer.provideMerge(SalesApprovals.layer),
  Layer.provideMerge(shared),
  Layer.provideMerge(foundation),
);
