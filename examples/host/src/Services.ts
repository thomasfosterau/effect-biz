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
import * as DocumentFiles from "@thomasfosterau/effect-biz/templates/DocumentFiles";
import * as DocumentTemplates from "@thomasfosterau/effect-biz/templates/DocumentTemplates";
import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";
import * as Australia from "@thomasfosterau/effect-biz/au/Australia";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as LineDimensions from "@thomasfosterau/effect-biz/dimensions/LineDimensions";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as Acquisitions from "@thomasfosterau/effect-biz-orm/assets/Acquisitions";
import * as Assets from "@thomasfosterau/effect-biz-orm/assets/Assets";
import * as Configurator from "@thomasfosterau/effect-biz-orm/configurator/Configurator";
import * as Dimensions from "@thomasfosterau/effect-biz-orm/dimensions/Dimensions";
import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
import * as EmployeeImporter from "@thomasfosterau/effect-biz/hr/EmployeeImporter";
import * as EmploymentContractImporter from "@thomasfosterau/effect-biz/hr/EmploymentContractImporter";
import * as PersonalRecordImporter from "@thomasfosterau/effect-biz/hr/PersonalRecordImporter";
import * as PositionImporter from "@thomasfosterau/effect-biz/hr/PositionImporter";
import * as AttributeImporter from "@thomasfosterau/effect-biz/catalogue/AttributeImporter";
import * as CategoryImporter from "@thomasfosterau/effect-biz/catalogue/CategoryImporter";
import * as PriceListImporter from "@thomasfosterau/effect-biz/catalogue/PriceListImporter";
import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
import * as SupplierProductImporter from "@thomasfosterau/effect-biz/catalogue/SupplierProductImporter";
import * as UnitImporter from "@thomasfosterau/effect-biz/catalogue/UnitImporter";
import * as OpeningStockImporter from "@thomasfosterau/effect-biz/inventory/OpeningStockImporter";
import * as WarehouseImporter from "@thomasfosterau/effect-biz/inventory/WarehouseImporter";
import * as PurchaseOrderImporter from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderImporter";
import * as SalesOrderImporter from "@thomasfosterau/effect-biz/sales/SalesOrderImporter";
import * as ContactImporter from "@thomasfosterau/effect-biz/party/ContactImporter";
import * as PartyAddressImporter from "@thomasfosterau/effect-biz/party/PartyAddressImporter";
import * as ProfileImporter from "@thomasfosterau/effect-biz/party/ProfileImporter";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as Imports from "@thomasfosterau/effect-biz-orm/imports/Imports";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as OrgChart from "@thomasfosterau/effect-biz-orm/hr/OrgChart";
import * as RateSource from "@thomasfosterau/effect-biz/exchange-rates/RateSource";
import * as ExchangeRates from "@thomasfosterau/effect-biz-orm/exchange-rates/ExchangeRates";
import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as CatalogueLink from "@thomasfosterau/effect-biz-orm/inventory/CatalogueLink";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
import * as TicketSalesLink from "@thomasfosterau/effect-biz-orm/service/SalesLink";
import * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as SqlStockReports from "@thomasfosterau/effect-biz-orm/inventory/StockReports";
import * as Invoicing from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
import * as Planning from "@thomasfosterau/effect-biz-orm/manufacturing/Planning";
import * as WorkOrders from "@thomasfosterau/effect-biz-orm/manufacturing/WorkOrders";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as WorkOrderLedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as AccountMappings from "@thomasfosterau/effect-biz-orm/ledger/AccountMappings";
import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";
import * as PaymentTerms from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";
import * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
import * as InvoiceDocuments from "@thomasfosterau/effect-biz/invoicing/InvoiceDocuments";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as PurchasingTimeline from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingTimeline";
import * as SqlTicketReports from "@thomasfosterau/effect-biz-orm/service/TicketReports";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as TicketTimeline from "@thomasfosterau/effect-biz-orm/service/TicketTimeline";
import * as CustomerOrders from "@thomasfosterau/effect-biz-orm/sales/CustomerOrders";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as SqlSalesReports from "@thomasfosterau/effect-biz-orm/sales/SalesReports";
import * as SalesDocuments from "@thomasfosterau/effect-biz/sales/SalesDocuments";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";
import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";
import * as SalesTimeline from "@thomasfosterau/effect-biz-orm/sales/SalesTimeline";
import * as SqlAttachments from "@thomasfosterau/effect-biz-orm/sql/SqlAttachments";
import * as SqlAuditTrail from "@thomasfosterau/effect-biz-orm/sql/SqlAuditTrail";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SalesTax from "@thomasfosterau/effect-biz/tax/SalesTax";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as PaymentLedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as BillsInventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";
import * as Bills from "@thomasfosterau/effect-biz-orm/bills/Bills";
import * as Payables from "@thomasfosterau/effect-biz-orm/payables/Payables";
import * as ReceiptLedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as Receivables from "@thomasfosterau/effect-biz-orm/receivables/Receivables";
import * as ReceivablesSalesLink from "@thomasfosterau/effect-biz-orm/receivables/SalesLink";
import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";
import * as Webhooks from "@thomasfosterau/effect-biz-orm/webhooks/Webhooks";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as BankFiles from "./BankFiles.ts";
import * as Access from "./Access.ts";
import * as Database from "./Database.ts";
import * as SalesApprovals from "./SalesApprovals.ts";
import * as Secrets from "./Secrets.ts";

/** Where everything is kept. */
const stores = Layer.mergeAll(
  SqlOutbox.layer(),
  SqlAttachments.layer,
  SqlAuditTrail.layer,
  Secrets.layer,
  SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer)),
).pipe(Layer.provideMerge(Database.layerMigrated));

/** What an application decides for the modules, or answers them with. */
const answers = Layer.mergeAll(
  // The seeded companies are in Australia and New Zealand: list a locale for each country you know.
  Localisation.layer([Australia.locale]),
  // Documents have no logo or address of yours: look them up here.
  Document.layerUnbranded,
  Extension.layerEmpty,
  // Rates are entered by hand: give it a source to import them from.
  RateSource.layerNone,
  LeadScoring.layer([]),
  // An example: give it the rules of the law and the agreements that your companies are under.
  LeaveRules.layer({
    "example.four-weeks": LeaveRules.proportional({
      leave: Decimal.make("4"),
      per: Decimal.make("52"),
      rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
    }),
  }),
  // Tracking numbers are written down: give it your carriers to ask them for rates and labels.
  Carriers.layerNone,
  // What the modules that post to the ledger need accounts for.
  PostingNeeds.layer(
    Array.flatten([
      LedgerLink.needs,
      WorkOrderLedgerLink.needs,
      InvoiceLedgerLink.needs,
      ReceiptLedgerLink.needs,
      BillLedgerLink.needs,
      PaymentLedgerLink.needs,
      ExchangeAccounts.needs,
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

/** Where files are kept. They are lost when the host stops: give it a bucket or a folder instead. */
const files = BlobStore.layerMemory;

/** What every module's services are built on. */
const foundation = Layer.mergeAll(
  Access.layerRequestContext,
  Attachments.layer().pipe(Layer.provide(files)),
  // What other modules ask of stock.
  CatalogueLink.layerUsage,
  CatalogueLink.layerCosts,
  // What credit checks go by.
  ReceivablesSalesLink.layerCreditExposure,
  // What segments ask of sales.
  CustomerOrders.layerLastOrders,
  // No period closes on what the subscribers that post to the ledger have not posted yet.
  Layer.unwrap(
    Effect.map(
      Effect.all(
        [
          LedgerLink.poster,
          WorkOrderLedgerLink.poster,
          BillsInventoryLink.poster,
          BillLedgerLink.poster,
        ],
        { concurrency: 1 },
      ),
      (posters) =>
        WaitingPostings.layer([
          ...posters,
          InvoiceLedgerLink.poster,
          ReceiptLedgerLink.poster,
          PaymentLedgerLink.poster,
        ]),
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
  // What tax quotations and orders show: by each company's own codes, and its customers' treatment.
  SalesTax.layer.pipe(Layer.provideMerge(Taxes.layer.pipe(Layer.provideMerge(Tax.layer)))),
  // A configured product costs what its options add.
  Catalogue.layer({ rounding: "half-from-zero" }).pipe(
    Layer.provide(Configurator.layerConfiguredPrices),
  ),
  // Approvals ask the chart of employees who somebody's manager is.
  Workflow.layer.pipe(Layer.provide(OrgChart.layer)),
).pipe(Layer.provideMerge(PartyDirectory.layer));

/** Stock, whose shipments go where the sales order says. */
const inventory = Inventory.layer.pipe(Layer.provide(SalesLink.layerShippingAddresses));

/** Tickets, from which staff start returns, and on which customers see their own orders. */
const tickets = TicketSalesLink.layer.pipe(
  Layer.provideMerge(
    Service.layer().pipe(
      Layer.provide(
        TicketRecords.layer(Effect.all([TicketSalesLink.customerRecords], { concurrency: 1 })),
      ),
    ),
  ),
);

/** Every service, over a `SqlClient`, a `Dialect` and a `Directory`. */
export const layer = Layer.mergeAll(
  Crm.layer,
  Crm.layerTimeline(
    Effect.all([TicketTimeline.source, SalesTimeline.source, PurchasingTimeline.source], {
      concurrency: 1,
    }),
  ),
  tickets,
  SalesDocuments.layer,
  SalesReports.layer.pipe(Layer.provideMerge(SqlSalesReports.layer)),
  // Bills read the orders that they are for.
  Layer.mergeAll(
    Bills.layer,
    PurchaseOrderDocuments.layer.pipe(Layer.provide(PurchasingLink.layerDeliveryPlaces)),
  ).pipe(Layer.provideMerge(Purchasing.layer)),
  TicketReports.layer.pipe(Layer.provideMerge(SqlTicketReports.layer)),
  StockReports.layer.pipe(Layer.provideMerge(SqlStockReports.layer)),
  Payables.layer.pipe(Layer.provide(BankFiles.layer)),
  Receivables.layer,
  // Slips do not say which order they are for: look up its number here.
  PackingSlipDocuments.layer.pipe(
    Layer.provide(SalesLink.layerShippedOrders),
    Layer.provideMerge(inventory),
  ),
  // To give a company its own templates, answer `CompanyTemplates` here.
  // Nothing here makes a PDF: a browser prints the pages that `Pages.ts` serves.
  DocumentFiles.layer.pipe(
    Layer.provide(PdfRenderer.layerNone),
    Layer.provideMerge(
      DocumentTemplates.layer().pipe(Layer.provide(DocumentTemplates.layerNoCompanyTemplates)),
    ),
  ),
  // What is configured is made by a bill and a routing of its own.
  Configurator.layer.pipe(Layer.provideMerge(Manufacturing.layer)),
  // Work orders reserve what they take, and say what they bring. Planning reads what there is,
  // what is promised and what is to come, and plans more of them.
  Planning.layer.pipe(Layer.provideMerge(WorkOrders.layer), Layer.provide(inventory)),
  // What can be brought in from files: add an importer of your own beside the modules'.
  Imports.layer.pipe(
    Layer.provide(files),
    Layer.provide(
      Importer.layer(
        Effect.all(
          [
            PartyImporter.parties,
            PartyAddressImporter.addresses,
            ContactImporter.contacts,
            ProfileImporter.customerProfiles,
            ProfileImporter.supplierProfiles,
            ProfileImporter.creditHolds,
            UnitImporter.units,
            CategoryImporter.categories,
            AttributeImporter.attributes,
            ProductImporter.products,
            ProductImporter.variants,
            SupplierProductImporter.supplierProducts,
            PriceListImporter.priceLists,
            PriceListImporter.prices,
            WarehouseImporter.warehouses,
            WarehouseImporter.locations,
            OpeningStockImporter.openingStock,
            SalesOrderImporter.orders,
            PurchaseOrderImporter.orders,
            DepartmentImporter.departments,
            PositionImporter.positions,
            EmployeeImporter.employees,
            EmploymentContractImporter.contracts,
            PersonalRecordImporter.personalRecords,
          ],
          { concurrency: 1 },
        ),
      ),
    ),
    Layer.provideMerge(Hr.layer),
    // What opening stock and open orders are saved by.
    Layer.provide([inventory, Purchasing.layer]),
  ),
  Assets.layerFiles,
  // Assets are somewhere, and somebody has them.
  Layer.merge(Assets.layer, Acquisitions.layer).pipe(
    Layer.provide(inventory),
    Layer.provideMerge(Hr.layer),
  ),
  Hr.layerLeave,
  Hr.layerLeaveRequests,
  LineDimensions.layer.pipe(Layer.provideMerge(Dimensions.layer)),
  // Where the tenant wants to be told of its events, and what was sent there.
  Webhooks.layer,
  // No invoice is issued that the ledger would not take.
  InvoiceDocuments.layer.pipe(
    Layer.provideMerge(Invoicing.layer),
    Layer.provide(InvoiceLedgerLink.layerPostings),
    Layer.provideMerge(AccountMappings.layer.pipe(Layer.provideMerge(Ledger.layer))),
  ),
).pipe(
  // What inventory reads, and so beneath it.
  Layer.provideMerge(Sales.layer),
  Layer.provideMerge(SalesApprovals.layer),
  Layer.provideMerge(shared),
  Layer.provideMerge(foundation),
);
