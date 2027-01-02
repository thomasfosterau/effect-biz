/**
 * Who a request is from, and what they may do.
 *
 * The first half stands in for the application's own sign-in: it believes the
 * `x-user-id` header, so never serve it to anybody. The second is effect-auth's
 * policies over every module's actions, which a real application writes too.
 */
import * as LookUp from "@thomasfosterau/effect-biz-orm/LookUp";
import * as CatalogueStorage from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as SalesStorage from "@thomasfosterau/effect-biz-orm/sales/Sales";
import * as PurchasingStorage from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as PurchasingSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingSubscriber";
import * as InventoryStorage from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
import * as TicketSalesLink from "@thomasfosterau/effect-biz-orm/service/SalesLink";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as BillStorage from "@thomasfosterau/effect-biz-orm/bills/Bills";
import * as BillsInventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";
import * as PayableStorage from "@thomasfosterau/effect-biz-orm/payables/Payables";
import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
import * as PayablesPurchasingLink from "@thomasfosterau/effect-biz-orm/payables/PurchasingLink";
import * as ReceivableStorage from "@thomasfosterau/effect-biz-orm/receivables/Receivables";
import * as InvoicingLink from "@thomasfosterau/effect-biz-orm/receivables/InvoicingLink";
import * as InvoiceStorage from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
import * as PlanningStorage from "@thomasfosterau/effect-biz-orm/manufacturing/Planning";
import * as AssetStorage from "@thomasfosterau/effect-biz-orm/assets/Assets";
import * as PlanningPurchasingLink from "@thomasfosterau/effect-biz-orm/manufacturing/PurchasingLink";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";
import * as PaymentLedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import * as PaymentBatches from "@thomasfosterau/effect-biz/payables/PaymentBatches";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import * as ReceiptLedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import * as WebhookEndpoints from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoints";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as InvoiceSalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkOrderLedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as SalesTax from "@thomasfosterau/effect-biz/tax/SalesTax";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

/** Somebody who may call the host. */
export interface Account {
  /** The one tenant they belong to. */
  readonly tenantId: Tenancy.TenantId;
  /** What they are authorised as. */
  readonly principal: Auth.Entity.EntityRef;
  /** The roles the policies below are about. */
  readonly roles: ReadonlyArray<"admin" | "staff">;
}

/** Everybody who may call the host: the application's own users, in life. */
export class Directory extends Context.Service<Directory, ReadonlyArray<Account>>()(
  "example-host/Directory",
) {}

/** The headers a request says who it is from with. */
const Credentials = Schema.Struct({
  "x-tenant-id": Tenancy.TenantId,
  "x-company-id": Tenancy.CompanyId,
  "x-user-id": Schema.NonEmptyString,
});

/**
 * Whom each request acts for. It checks what every host has to: that the user
 * belongs to the tenant, and that the company is one of the tenant's.
 */
export const layerRequestContext: Layer.Layer<
  Api.RequestContext,
  never,
  Directory | Company.CompanyRepository
> = Layer.effect(
  Api.RequestContext,
  Effect.gen(function* () {
    const accounts = yield* Directory;
    const companies = yield* Company.CompanyRepository;

    return {
      resolve: Effect.fn("RequestContext.resolve")(function* (headers) {
        const {
          "x-tenant-id": tenantId,
          "x-company-id": companyId,
          "x-user-id": user,
        } = yield* Schema.decodeUnknownEffect(Credentials)(headers).pipe(
          Effect.mapError(() => new Api.Unauthenticated()),
        );
        const { principal } = yield* Effect.fromOption(
          Array.findFirst(
            accounts,
            (account) => account.principal.id === user && account.tenantId === tenantId,
          ),
          () => new Api.Unauthenticated(),
        );
        yield* companies.get(companyId).pipe(
          Tenancy.withTenant(tenantId),
          Effect.catchTag("NotFound", () =>
            Effect.fail(
              BizError.Forbidden.make({
                action: Authorization.company.action("read"),
                resource: Auth.Entity.formatRef(Auth.Entity.ref("Company", companyId)),
              }),
            ),
          ),
        );

        return { tenantId, companyId, principal, actor: Authorization.toActor(principal) };
      }),
    };
  }),
);

/** What staff do every day. */
const everyday = [
  Parties.actions,
  Profiles.customerActions,
  Profiles.supplierActions,
  Units.actions,
  Categories.actions,
  Attributes.actions,
  Products.actions,
  SupplierProducts.actions,
  PriceLists.actions,
  PriceListItems.actions,
  DiscountRules.actions,
  Pricing.actions,
  Leads.actions,
  Consents.actions,
  Segments.actions,
  Activities.actions,
  Timeline.actions,
  Pipelines.actions,
  Opportunities.actions,
  TicketAccess.actions,
  CannedResponses.actions,
  Quotations.actions,
  SalesOrders.actions,
  Invoicing.actions,
  SalesReturns.actions,
  SalesReports.actions,
  PurchaseRequisitions.actions,
  RequestsForQuotation.actions,
  PurchaseOrders.actions,
  Receiving.actions,
  Replenishment.actions,
  Bills.actions,
  Payables.actions,
  Receivables.actions,
  Allocations.actions,
  Warehouses.actions,
  Locations.actions,
  InventorySettings.actions,
  Stock.actions,
  Lots.actions,
  Reservations.actions,
  Arrivals.actions,
  Valuations.actions,
  Receipts.actions,
  Transfers.actions,
  Adjustments.actions,
  Stocktakes.actions,
  Shipments.actions,
  ReplenishmentRules.actions,
  StockReports.actions,
  TicketReports.actions,
  Accounts.actions,
  Journals.actions,
  Balances.actions,
  RateEntries.actions,
  PaymentTerms.actions,
  Invoices.actions,
  BillsOfMaterials.actions,
  CreditNotes.actions,
  Routings.actions,
  WorkCentres.actions,
  WorkOrders.actions,
  Planning.actions,
  Forecasts.actions,
  LotSizes.actions,
  Approvals.actions,
  Delegations.actions,
];

/** Every action there is, so that a policy that misspells one stops the host from starting. */
const model = Authorization.model({
  principals: ["User", Auth.System.entityType],
  catalogues: [
    ...everyday,
    AccountMappings.actions,
    PayeeAccounts.actions,
    PaymentBatches.actions,
    CustomerPayments.actions,
    Periods.actions,
    TaxCodes.actions,
    TaxSettings.actions,
    BillSettings.actions,
    ApprovalPolicies.actions,
    Assets.actions,
    Employees.actions,
    EmploymentContracts.actions,
    Checklists.actions,
    ChecklistTemplates.actions,
    LeaveLedger.actions,
    LeaveTypes.actions,
    PersonalRecords.actions,
    Departments.actions,
    Positions.actions,
    Dimensions.actions,
    DimensionValues.actions,
    DimensionSettings.actions,
    DimensionDefaults.actions,
    // For admins: a file is saved row by row, as whoever commits it.
    ImportJobs.actions,
    ImportMappings.actions,
    ImportReferences.actions,
    Queues.actions,
    TicketRouting.actions,
    TicketTargets.actions,
    // For admins too: an endpoint is sent the tenant's events, and a delivery holds one.
    WebhookEndpoints.actions,
    WebhookDeliveries.actions,
    Authorization.company,
  ],
  entities: {
    User: { ...PartyAccess.declaration, memberOf: ["Role"] },
    Role: {},
  },
});

const { eq, inScope, permit } = Auth.Policy;

const role = (name: Account["roles"][number]) => Auth.Entity.ref("Role", name);
const action = (id: string) => eq(Auth.Entity.ref("Action", id));
const website = eq(Auth.System.ref("website"));
const stockPoster = eq(Auth.System.ref(LedgerLink.NAME));
const invoicePoster = eq(Auth.System.ref(InvoiceLedgerLink.NAME));
const invoiceRaiser = eq(Auth.System.ref(InvoiceSalesLink.NAME));
const ticketReporter = eq(Auth.System.ref(TicketReports.NAME));
const stockReporter = eq(Auth.System.ref(StockReports.NAME));
const salesReporter = eq(Auth.System.ref(SalesReports.NAME));
const receiptPoster = eq(Auth.System.ref(ReceiptLedgerLink.NAME));
const billPoster = eq(Auth.System.ref(BillLedgerLink.NAME));
const paymentPoster = eq(Auth.System.ref(PaymentLedgerLink.NAME));
const orderRunner = eq(Auth.System.ref(WorkOrders.NAME));
const workOrderPoster = eq(Auth.System.ref(WorkOrderLedgerLink.NAME));
const taxEstimator = eq(Auth.System.ref(SalesTax.NAME));

/** What working out tax reads. */
const taxReads = [
  TaxCodes.actions.action("read"),
  TaxCodes.actions.action("list"),
  TaxSettings.actions.action("read"),
];

/** What only the system does: answering what sales asks to have invoiced, and saying what is paid. */
const systemOnly = HashSet.make<ReadonlyArray<string>>(
  Invoices.actions.action("raise"),
  CreditNotes.actions.action("raise"),
  Invoices.actions.action("record-paid"),
  // Staff are not to rate their own help: this is for a page that a guest reaches by a link of theirs.
  TicketAccess.actions.action("rate-as-requester"),
);

/** What staff see of how the business is arranged, and of what its figures are told apart by. */
const chartReads = [
  Departments.actions.action("read"),
  Departments.actions.action("list"),
  Positions.actions.action("read"),
  Positions.actions.action("list"),
  Dimensions.actions.action("read"),
  Dimensions.actions.action("list"),
  DimensionValues.actions.action("read"),
  DimensionValues.actions.action("list"),
  DimensionSettings.actions.action("read"),
  DimensionDefaults.actions.action("read"),
];

/** What staff see of how tickets are shared out, and how soon they are to answer. */
const queueReads = [
  Queues.actions.action("read"),
  Queues.actions.action("list"),
  TicketRouting.actions.action("read"),
  TicketTargets.actions.action("read"),
];

const policies = [
  permit({ id: "admins-do-everything", principal: inScope(role("admin")) }),
  ...Array.map(
    Array.filter(
      Array.flatMap(everyday, ({ ids }): ReadonlyArray<string> => ids),
      (id) => !HashSet.has(systemOnly, id),
    ),
    (id) => permit({ id: `staff-${id}`, principal: inScope(role("staff")), action: action(id) }),
  ),
  // Staff see what is closed. Closing, and posting to what is closed, is for admins.
  permit({
    id: "staff-read-periods",
    principal: inScope(role("staff")),
    action: action(Periods.actions.action("read")),
  }),
  // So do they which accounts the modules post to. Changing that is for admins too.
  permit({
    id: "staff-read-account-mappings",
    principal: inScope(role("staff")),
    action: action(AccountMappings.actions.action("read")),
  }),
  // And enter the accounts that payees are paid into, which an admin checks.
  ...Array.map(["add", "read", "list", "retire"] as const, (verb) =>
    permit({
      id: `staff-${verb}-payee-accounts`,
      principal: inScope(role("staff")),
      action: action(PayeeAccounts.actions.action(verb)),
    }),
  ),
  // They choose what to pay as well. An admin takes the file to the bank, and says what came of it.
  ...Array.map(["create", "read", "list", "update", "submit", "cancel"] as const, (verb) =>
    permit({
      id: `staff-${verb}-payment-batches`,
      principal: inScope(role("staff")),
      action: action(PaymentBatches.actions.action(verb)),
    }),
  ),
  // They keep the register of assets. Taking one off it is for admins.
  ...Array.map(["create", "read", "list", "update", "set-status", "transfer"] as const, (verb) =>
    permit({
      id: `staff-${verb}-assets`,
      principal: inScope(role("staff")),
      action: action(Assets.actions.action(verb)),
    }),
  ),
  // And write down what customers paid. Paying it back, and taking either back, is for admins.
  ...Array.map(["record", "read", "list"] as const, (verb) =>
    permit({
      id: `staff-${verb}-customer-payments`,
      principal: inScope(role("staff")),
      action: action(CustomerPayments.actions.action(verb)),
    }),
  ),
  // And how the company taxes what it sells and buys.
  ...Array.map(taxReads, (id) =>
    permit({ id: `staff-${id}`, principal: inScope(role("staff")), action: action(id) }),
  ),
  // And its departments, positions and dimensions. Who works here, on what terms and under whom is for admins:
  // it is personal, and it decides who approves what somebody asks for.
  ...Array.map(chartReads, (id) =>
    permit({ id: `staff-${id}`, principal: inScope(role("staff")), action: action(id) }),
  ),
  // And the queues that tickets go to, and how soon they are to be answered. Changing either is for admins.
  ...Array.map(queueReads, (id) =>
    permit({ id: `staff-${id}`, principal: inScope(role("staff")), action: action(id) }),
  ),
  // What shows the tax on quotations and orders.
  ...Array.map([...taxReads, Profiles.customerActions.action("read")], (id) =>
    permit({ id: `tax-estimate-${id}`, principal: taxEstimator, action: action(id) }),
  ),
  // What the modules read of each other, so that whoever places an order needs no more than that.
  ...LookUp.policies([
    CatalogueStorage.lookUp,
    Crm.lookUp,
    Service.lookUp,
    SalesStorage.lookUp,
    PurchasingStorage.lookUp,
    PurchasingSubscriber.lastPrices,
    InventoryStorage.lookUp,
    SalesLink.lookUp,
    TicketSalesLink.lookUp,
    PurchasingLink.lookUp,
    BillStorage.lookUp,
    BillsInventoryLink.lookUp,
    PayableStorage.lookUp,
    BillsLink.lookUp,
    PayablesPurchasingLink.lookUp,
    InvoiceStorage.lookUp,
    ReceivableStorage.lookUp,
    InvoicingLink.lookUp,
    Manufacturing.lookUp,
    PlanningStorage.lookUp,
    PlanningPurchasingLink.lookUp,
    Hr.lookUp,
    AssetStorage.lookUp,
  ]),
  // What does for a work order all that it asks of stock.
  ...Array.map(
    [
      Warehouses.actions.action("read"),
      Reservations.actions.action("request"),
      Reservations.actions.action("release"),
      Reservations.actions.action("read"),
      Arrivals.actions.action("read"),
      Stock.actions.action("post"),
      Arrivals.actions.action("expect"),
      Valuations.actions.action("read"),
    ],
    (id) => permit({ id: `work-orders-${id}`, principal: orderRunner, action: action(id) }),
  ),
  // The subscriber that posts what work orders cost.
  ...Array.map(
    [
      WorkOrders.actions.action("cost"),
      AccountMappings.actions.action("read"),
      Journals.actions.action("record"),
    ],
    (id) => permit({ id: `work-posts-${id}`, principal: workOrderPoster, action: action(id) }),
  ),
  // The subscriber that posts what stock is worth.
  ...Array.map(
    [
      Stock.actions.action("read"),
      AccountMappings.actions.action("read"),
      Journals.actions.action("record"),
    ],
    (id) => permit({ id: `stock-posts-${id}`, principal: stockPoster, action: action(id) }),
  ),
  // The one that posts invoices, and what asks the ledger before one is issued.
  ...Array.map(
    [
      Invoices.actions.action("read"),
      CreditNotes.actions.action("read"),
      AccountMappings.actions.action("read"),
      Accounts.actions.action("read"),
      Journals.actions.action("list"),
      Journals.actions.action("record"),
    ],
    (id) => permit({ id: `invoice-posts-${id}`, principal: invoicePoster, action: action(id) }),
  ),
  // The ones that draft what sales asks to have invoiced and credited, and tell the order what came of it.
  ...Array.map(
    [
      SalesOrders.actions.action("read"),
      Invoicing.actions.action("record"),
      Invoicing.actions.action("request"),
      Parties.actions.action("read"),
      ...Array.map(["create", "raise", "read", "list", "archive"] as const, (verb) =>
        Invoices.actions.action(verb),
      ),
      ...Array.map(["read", "list"] as const, (verb) => SalesReturns.actions.action(verb)),
      ...Array.map(["create", "raise", "read", "list"] as const, (verb) =>
        CreditNotes.actions.action(verb),
      ),
    ],
    (id) => permit({ id: `invoice-raises-${id}`, principal: invoiceRaiser, action: action(id) }),
  ),
  // The subscriber that adds up what stock moved.
  permit({
    id: "stock-reports-read-stock",
    principal: stockReporter,
    action: action(Stock.actions.action("read")),
  }),
  // And the one that adds up what was ordered.
  ...Array.map(["read", "list"] as const, (verb) =>
    permit({
      id: `sales-reports-${verb}-orders`,
      principal: salesReporter,
      action: action(SalesOrders.actions.action(verb)),
    }),
  ),
  // And the one that counts which tickets were answered in time, and how they were rated.
  ...Array.map(["read", "list"] as const, (verb) =>
    permit({
      id: `ticket-reports-${verb}-tickets`,
      principal: ticketReporter,
      action: action(TicketAccess.actions.action(verb)),
    }),
  ),
  // The one that posts bills, which reads what they are for.
  ...Array.map(
    [
      Bills.actions.action("read"),
      Receiving.actions.action("match"),
      Products.actions.action("list"),
      AccountMappings.actions.action("read"),
      Journals.actions.action("record"),
    ],
    (id) => permit({ id: `bill-posts-${id}`, principal: billPoster, action: action(id) }),
  ),
  // The one that posts payments, which reads what they pay.
  ...Array.map(
    [
      PaymentBatches.actions.action("read"),
      Payables.actions.action("read"),
      AccountMappings.actions.action("read"),
      Journals.actions.action("record"),
    ],
    (id) => permit({ id: `payment-posts-${id}`, principal: paymentPoster, action: action(id) }),
  ),
  // The one that posts what customers paid.
  ...Array.map([AccountMappings.actions.action("read"), Journals.actions.action("record")], (id) =>
    permit({ id: `receipt-posts-${id}`, principal: receiptPoster, action: action(id) }),
  ),
  // The website's forms, which anybody fills in.
  permit({
    id: "website-captures-leads",
    principal: website,
    action: action(Leads.actions.action("capture")),
  }),
  permit({
    id: "website-opens-tickets",
    principal: website,
    action: action(TicketAccess.actions.action("open-as-guest")),
  }),
  // Customers and their own tickets.
  ...TicketAccess.policies,
];

/** What the policies read: a user's roles and party, and a ticket's requester. */
const layerResolvers = Layer.unwrap(
  Effect.gen(function* () {
    const accounts = yield* Directory;

    const roles = Auth.Authorizer.memoryEntityResolver(
      Array.map(accounts, (account) =>
        Auth.Entity.entity(account.principal, { parents: Array.map(account.roles, role) }),
      ),
    );
    return Authorization.layerResolvers({
      User: yield* PartyDirectory.resolver(roles),
      Ticket: yield* Service.resolver,
    });
  }),
);

/** The `Authorizer` every module asks, and the resolver behind it. */
export const layerAuthorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({ policies, model }),
).pipe(Layer.provideMerge(layerResolvers));
