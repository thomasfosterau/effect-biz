/**
 * The demo tenant's data, made through the same services the APIs call: two
 * companies that share products and parties, and each have their own prices,
 * numbers, approval policies, warehouse and chart of accounts.
 */
import * as Auth from "@thomasfosterau/effect-auth";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Starter from "@thomasfosterau/effect-biz/au/Starter";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import * as Dimension from "@thomasfosterau/effect-biz/dimensions/Dimension";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as WorkOrderLedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as PaymentLedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as ReceiptLedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as BusinessHours from "@thomasfosterau/effect-biz/service/BusinessHours";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import type * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Demo from "./Demo.ts";

const EACH = Quantity.UnitCode.make("EA");

/** The products, and what each costs to buy (AUD) and to sell, by company. */
const range = [
  { sku: "DESK-OAK", name: "Oak desk", cost: "310", aud: "690", nzd: "760" },
  { sku: "CHAIR-MESH", name: "Mesh chair", cost: "120", aud: "289", nzd: "320" },
  { sku: "LAMP-ARM", name: "Swing-arm lamp", cost: "38", aud: "95", nzd: "105" },
] as const;

const businesses = [
  {
    id: Demo.australia,
    legalName: "Example Furniture Pty Ltd",
    country: "AU",
    currency: "AUD",
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: { month: 7, day: 1 },
    city: "Sydney",
    postcode: "2000",
    price: "aud",
    tax: { from: "2000-07-01", percentage: "10" },
  },
  {
    id: Demo.newZealand,
    legalName: "Example Furniture (NZ) Limited",
    country: "NZ",
    currency: "NZD",
    locale: "en-NZ",
    timeZone: "Pacific/Auckland",
    fiscalYearStart: { month: 4, day: 1 },
    city: "Auckland",
    postcode: "1010",
    price: "nzd",
    tax: { from: "2010-10-01", percentage: "15" },
  },
] as const;

type Business = (typeof businesses)[number];

const money = (amount: string, currency: string) =>
  Money.make(Decimal.make(amount), Currency.make(currency));

const addCompany = Effect.fnUntraced(function* (business: Business) {
  const companies = yield* Company.CompanyRepository;
  // `Company.create` picks an id of its own; the README's requests need these.
  yield* companies.insert(
    new Company.Company({
      id: business.id,
      legalName: business.legalName,
      tradingName: Option.none(),
      registrations: [],
      baseCurrency: Currency.make(business.currency),
      country: Country.CountryCode.make(business.country),
      locale: business.locale,
      timeZone: business.timeZone,
      fiscalYearStart: new Company.FiscalYearStart(business.fiscalYearStart),
      rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
      audit: yield* Audit.created,
    }),
  );
});

/** What each company numbers, and how. */
const numbered: ReadonlyArray<readonly [NumberSequence.DocumentType, string]> = [
  [Quotation.documentType, "Q-{#}"],
  [SalesOrder.documentType, "SO-{#}"],
  [SalesReturn.documentType, "RMA-{#}"],
  [PurchaseRequisition.documentType, "PR-{#}"],
  [RequestForQuotation.documentType, "RFQ-{#}"],
  [PurchaseOrder.documentType, "PO-{#}"],
  [Bill.documentType, "BILL-{#}"],
  [PaymentBatch.documentType, "PAY-{#}"],
  [StockReceipt.documentType, "GR-{#}"],
  [StockTransfer.documentType, "ST-{#}"],
  [StockAdjustment.documentType, "SA-{#}"],
  [Stocktake.documentType, "SC-{#}"],
  [Shipment.documentType, "SH-{#}"],
  [WorkOrder.documentType, "WO-{#}"],
  [Invoice.documentType, "INV-{#}"],
  [CreditNote.documentType, "CN-{#}"],
  [CustomerPayment.documentType, "PAY-{#}"],
  [Journal.documentType, "J-{#}"],
  [Ticket.DOCUMENT_TYPE, "T-{#}"],
  [Asset.documentType, "A-{#}"],
  [Employee.documentType, "E-{#}"],
];

const manager: ApprovalPolicy.Step = {
  name: "Manager",
  approvers: {
    kind: "accounts",
    mode: "any",
    accounts: [
      { type: Demo.kim.type, id: Demo.kim.id },
      { type: Demo.ana.type, id: Demo.ana.id },
    ],
  },
};

/** Whoever the one who asks reports to. Ana reports to nobody, and orders without asking. */
const theirManager: ApprovalPolicy.Step = { name: "Manager", approvers: { kind: "manager" } };

/** Small purchases go through; everything else that asks waits for a manager. */
const rulesFor = (documentType: string, currency: string): ApprovalPolicy.Rules => {
  const others: ApprovalPolicy.Rule = { name: "Manager approves", steps: [manager] };
  if (documentType !== PurchaseOrder.ENTITY && documentType !== PurchaseRequisition.ENTITY) {
    return [others];
  }
  return [
    {
      name: "Small purchase",
      when: { amount: { currency: Currency.make(currency), below: Decimal.make("1000") } },
      steps: [],
    },
    documentType === PurchaseRequisition.ENTITY ? { ...others, steps: [theirManager] } : others,
  ];
};

const approved = [
  Quotation.ENTITY,
  SalesOrder.ENTITY,
  SalesReturn.ENTITY,
  PurchaseRequisition.ENTITY,
  PaymentBatch.ENTITY,
  PurchaseOrder.ENTITY,
  Bill.ENTITY,
  StockAdjustment.ENTITY,
  Stocktake.ENTITY,
];

const addProduct = Effect.fnUntraced(function* (item: (typeof range)[number]) {
  const products = yield* Products.Products;
  const { id } = yield* products.create({
    name: item.name,
    sku: item.sku,
    kind: "stocked",
    baseUnit: EACH,
    taxCategory: "standard",
  });
  const { variants } = yield* products.activate(id);

  return { ...item, variantId: variants[0].id };
});

type Stocked = (typeof range)[number] & { readonly variantId: Product.VariantId };

const address = (country: string, line: string, locality: string, postcode: string) =>
  new Address.Address({
    lines: [line],
    locality: Option.some(locality),
    subdivision: country === "AU" ? Option.some("NSW") : Option.none(),
    postcode: Option.some(postcode),
    country: Country.CountryCode.make(country),
  });

/** The customer, the person there who may open tickets, and the supplier. */
const addParties = Effect.fn("Seed.addParties")(function* () {
  const parties = yield* Parties.Parties;
  const at = address("AU", "1 Example Street", "Sydney", "2000");
  const customer = yield* parties.create({
    details: new Party.Organisation({ legalName: "Acme Studios Pty Ltd", tradingNames: [] }),
    displayName: "Acme Studios",
    roles: ["customer"],
    addresses: [
      { type: "billing", address: at },
      { type: "shipping", address: at },
    ],
    contactMechanisms: [{ kind: "email", value: "accounts@acme.example" }],
  });
  const person = yield* parties.create({
    details: new Party.Person({
      givenName: "Sam",
      familyName: Option.some("Example"),
      preferredName: Option.none(),
    }),
    roles: ["contact"],
    contactMechanisms: [{ kind: "email", value: "sam@acme.example" }],
  });
  yield* parties.relate(person.id, { kind: "contact-of", partyId: customer.id, role: "manager" });
  yield* parties.linkAccount(person.id, { type: Demo.sam.type, id: Demo.sam.id });
  const supplier = yield* parties.create({
    details: new Party.Organisation({ legalName: "Timber & Mesh Pty Ltd", tradingNames: [] }),
    displayName: "Timber & Mesh",
    roles: ["supplier"],
    contactMechanisms: [{ kind: "email", value: "orders@timber-mesh.example" }],
  });

  return { customerId: customer.id, supplierId: supplier.id };
});

const addTerms = Effect.fnUntraced(function* (
  supplierId: Party.PartyId,
  products: ReadonlyArray<Stocked>,
) {
  const terms = yield* SupplierProducts.SupplierProducts;
  yield* Effect.forEach(
    products,
    ({ sku, cost, variantId }) =>
      terms.create({
        supplierId,
        variantId,
        supplierSku: `TM-${sku}`,
        leadTimeDays: 7,
        prices: [{ price: money(cost, "AUD"), validity: {} }],
        isPreferred: true,
      }),
    { concurrency: 1, discard: true },
  );
});

/** What the tenant's companies share of finance: the rates they convert at, and when they are paid. */
const addFinance = Effect.fnUntraced(function* () {
  const rates = yield* RateEntries.RateEntries;
  const terms = yield* PaymentTerms.PaymentTerms;
  yield* Effect.forEach(
    [
      ["AUD", "NZD", "1.1"],
      ["NZD", "AUD", "0.9"],
    ] as const,
    ([from, to, value]) =>
      rates.enter({
        from: Currency.make(from),
        to: Currency.make(to),
        rate: new Rate.Rate({ value: Decimal.make(value) }),
        on: CalendarDate.CalendarDate.make("2020-01-01"),
        source: "example",
      }),
    { concurrency: 1, discard: true },
  );
  yield* terms.create({
    code: "NET30",
    name: "30 days",
    instalments: [{ parts: 1, due: { _tag: "Days", days: 30 } }],
  });
  yield* terms.create({
    code: "20TH",
    name: "The 20th of next month, less 2% within a week",
    instalments: [{ parts: 1, due: { _tag: "DayOfMonth", day: 20, months: 1 } }],
    earlyPayment: { percentage: percent("2"), days: 7 },
  });
});

/** What a company keeps for itself: its numbers, approvals, pipeline, prices and terms of trade. */
const setUp = Effect.fnUntraced(function* (
  business: Business,
  products: ReadonlyArray<Stocked>,
  { customerId, supplierId }: Effect.Success<ReturnType<typeof addParties>>,
) {
  const { id: companyId, currency } = business;
  const policies = yield* ApprovalPolicies.ApprovalPolicies;
  const profiles = yield* Profiles.Profiles;
  const items = yield* PriceListItems.PriceListItems;
  yield* Effect.forEach(
    numbered,
    ([documentType, pattern]) =>
      NumberSequence.define({
        companyId,
        documentType,
        pattern: NumberSequence.Pattern.make(pattern),
      }),
    { concurrency: 1, discard: true },
  );
  yield* Effect.forEach(
    approved,
    (documentType) => policies.create({ documentType, rules: rulesFor(documentType, currency) }),
    { concurrency: 1, discard: true },
  );
  yield* Pipelines.Pipelines.use((pipelines) =>
    pipelines.create({
      name: "New business",
      stages: [
        { name: "Qualified", probability: percent("20") },
        { name: "Quoted", probability: percent("60"), requiredFields: ["value"] },
      ],
    }),
  );
  const list = yield* PriceLists.PriceLists.use((lists) =>
    lists.create({ name: "Retail", currency: Currency.make(currency), isTaxInclusive: false }),
  );
  yield* Effect.forEach(
    products,
    (item) =>
      items.create({
        priceListId: list.id,
        targetKind: "variant",
        targetId: item.variantId,
        unit: EACH,
        breaks: [
          {
            from: Decimal.make("0"),
            pricing: { _tag: "Fixed", price: money(item[business.price], currency) },
          },
        ],
      }),
    { concurrency: 1, discard: true },
  );
  yield* profiles.setCustomerProfile(companyId, customerId, {
    currency: Currency.make(currency),
    creditLimit: money("20000", currency),
    paymentTerms: "NET30",
  });
  yield* profiles.setSupplierProfile(companyId, supplierId, {
    currency: Currency.make("AUD"),
    leadTimeDays: 7,
    paymentTerms: "20TH",
  });
});

/** The tax on what the company sells and buys. Check your own country's rules: this is an example. */
const addTax = Effect.fnUntraced(function* ({ tax }: Business) {
  const codes = yield* TaxCodes.TaxCodes;
  const rates = [
    { from: CalendarDate.CalendarDate.make(tax.from), percentage: percent(tax.percentage) },
  ];
  const collected = yield* codes.create({
    code: "GST",
    name: "GST on sales",
    use: "sales",
    kind: "taxable",
    rates,
  });
  const exports = yield* codes.create({
    code: "EXPORT",
    name: "Exports",
    use: "sales",
    kind: "zero-rated",
  });
  const paid = yield* codes.create({
    code: "GST-PAID",
    name: "GST on purchases",
    use: "purchases",
    kind: "taxable",
    rates,
  });
  yield* TaxSettings.TaxSettings.use((settings) =>
    settings.configure({
      rules: [
        { use: "sales", taxCodeId: collected.id },
        { use: "sales", treatment: "export", taxCodeId: exports.id },
        { use: "purchases", taxCodeId: paid.id },
      ],
    }),
  );
});

/** The company's warehouse, how its stock is valued, and what is in it to begin with. */
const stock = Effect.fnUntraced(function* (
  { currency, country, city, postcode }: Business,
  products: ReadonlyArray<Stocked>,
) {
  yield* InventorySettings.InventorySettings.use((settings) =>
    settings.configure({
      valuation: { method: "average" },
      approveAbove: Option.some(money("500", currency)),
    }),
  );
  const { id: warehouseId } = yield* Warehouses.Warehouses.use((warehouses) =>
    warehouses.create({
      code: "MAIN",
      name: city,
      address: address(country, "2 Example Street", city, postcode),
    }),
  );
  const receipts = yield* Receipts.Receipts;
  const { id } = yield* receipts.create({
    warehouseId,
    lines: Array.map(products, ({ variantId, cost }) => ({
      variantId,
      quantity: new Quantity.Quantity({ amount: Decimal.make("20"), unit: EACH }),
      unitCost: money(cost, "AUD"),
    })),
  });
  yield* receipts.post(id);
});

/** A chart of accounts to begin with. Modules post to the control accounts, and people to the rest. */
const chart = [
  { code: "1000", name: "Bank", kind: "asset", cashFlow: "cash" },
  { code: "1100", name: "Accounts receivable", kind: "asset", isControl: true },
  { code: "1200", name: "Stock", kind: "asset", isControl: true },
  { code: "1210", name: "Work in progress", kind: "asset", isControl: true },
  { code: "1300", name: "GST paid", kind: "asset", isControl: true },
  { code: "2000", name: "Accounts payable", kind: "liability", isControl: true },
  { code: "2100", name: "Goods received, not billed", kind: "liability", isControl: true },
  { code: "2200", name: "Freight and duty, not billed", kind: "liability", isControl: true },
  { code: "2300", name: "GST collected", kind: "liability", isControl: true },
  { code: "3000", name: "Share capital", kind: "equity" },
  { code: "3100", name: "Retained earnings", kind: "equity" },
  { code: "4000", name: "Sales", kind: "income" },
  { code: "5000", name: "Cost of sales", kind: "expense" },
  { code: "5100", name: "Stock adjustments", kind: "expense" },
  { code: "5200", name: "Cost variances", kind: "expense" },
  { code: "5300", name: "Work done on orders", kind: "expense" },
  { code: "6000", name: "Rent", kind: "expense" },
  { code: "6100", name: "Exchange gains and losses", kind: "expense" },
] as const;

/** Which of them the modules post to. Nothing here sells to a company of its own. */
const mapped = [
  [LedgerLink.purposes.stock, "1200"],
  [LedgerLink.purposes.workInProgress, "1210"],
  [LedgerLink.purposes.goodsReceived, "2100"],
  [LedgerLink.purposes.landedCost, "2200"],
  [LedgerLink.purposes.costOfGoodsSold, "5000"],
  [LedgerLink.purposes.adjustment, "5100"],
  [LedgerLink.purposes.scrap, "5100"],
  [LedgerLink.purposes.revaluation, "5100"],
  [LedgerLink.purposes.variance, "5200"],
  [WorkOrderLedgerLink.purposes.labour, "5300"],
  [WorkOrderLedgerLink.purposes.machine, "5300"],
  [WorkOrderLedgerLink.purposes.overhead, "5300"],
  [WorkOrderLedgerLink.purposes.consumables, "5300"],
  [WorkOrderLedgerLink.purposes.variance, "5200"],
  [InvoiceLedgerLink.purposes.receivable, "1100"],
  [InvoiceLedgerLink.purposes.revenue, "4000"],
  [ReceiptLedgerLink.purposes.bank, "1000"],
  [BillLedgerLink.purposes.payable, "2000"],
  [BillLedgerLink.purposes.priceVariance, "5200"],
  [BillLedgerLink.purposes.expense, "6000"],
  [PaymentLedgerLink.purposes.bank, "1000"],
  [ExchangeAccounts.purposes.gain, "6100"],
  [ExchangeAccounts.purposes.loss, "6100"],
  [TaxAccounts.purposes.collected, "2300"],
  [TaxAccounts.purposes.paid, "1300"],
] as const;

/** Where closing a year takes its profit or loss. */
const keepEarningsIn = (retainedEarningsId: Account.AccountId) =>
  Periods.Periods.use((periods) => periods.configure({ retainedEarningsId }));

const addChart = Effect.fnUntraced(function* () {
  const accounts = yield* Accounts.Accounts;
  const added = yield* Effect.forEach(chart, (account) => accounts.create(account), {
    concurrency: 1,
  });
  const idOf = (code: string) =>
    Effect.map(
      Effect.fromOption(Array.findFirst(added, (account) => account.code === code)),
      ({ id }) => id,
    );
  yield* keepEarningsIn(yield* idOf("3100"));
  const rules = yield* Effect.forEach(
    mapped,
    ([purpose, code]) => Effect.map(idOf(code), (accountId) => ({ purpose, accountId })),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) => mappings.set({ rules }));
});

/** The accounts of a company, and the tax on what it sells and buys: core has Australia's. */
const addBooks = Effect.fnUntraced(function* (business: Business) {
  if (business.country !== "AU") {
    yield* addChart();
    yield* addTax(business);
    return;
  }
  yield* Starter.setUp;
  const { items } = yield* Accounts.Accounts.use((accounts) =>
    accounts.find({ eq: { code: "3-1900" } }),
  );
  yield* Effect.forEach(items, ({ id }) => keepEarningsIn(id), { concurrency: 1, discard: true });
});

/** The people who work for the tenant, as their own accounts. */
const addStaff = Effect.fnUntraced(function* () {
  const parties = yield* Parties.Parties;
  const person = Effect.fnUntraced(function* (givenName: string, account: Auth.Entity.EntityRef) {
    const { id } = yield* parties.create({
      details: new Party.Person({
        givenName,
        familyName: Option.some("Example"),
        preferredName: Option.none(),
      }),
    });
    yield* parties.linkAccount(id, { type: account.type, id: account.id });

    return id;
  });

  return yield* Effect.all(
    { ana: person("Ana", Demo.ana), kim: person("Kim", Demo.kim), lee: person("Lee", Demo.lee) },
    { concurrency: 1 },
  );
});

/** Ana runs the company, and Kim heads the department that Lee is in, and has a laptop for. */
const employ = Effect.fnUntraced(function* (staff: Effect.Success<ReturnType<typeof addStaff>>) {
  const employees = yield* Employees.Employees;
  const startsOn = CalendarDate.CalendarDate.make("2024-07-01");
  const ana = yield* employees.hire({ partyId: staff.ana, startsOn });
  const kim = yield* employees.hire({
    partyId: staff.kim,
    startsOn,
    managerId: Option.some(ana.id),
  });
  const sales = yield* Departments.Departments.use((departments) =>
    departments.create({ code: "sales", name: "Sales", headId: kim.id }),
  );
  const lee = yield* employees.hire({
    partyId: staff.lee,
    startsOn,
    departmentId: Option.some(sales.id),
  });
  yield* Assets.Assets.use((assets) =>
    assets.create({
      category: "computers",
      description: "Laptop",
      custodianId: lee.id,
      departmentId: sales.id,
      placedOn: startsOn,
    }),
  );
});

const opening = (day: number) => new BusinessHours.Opening({ day, from: "09:00", to: "17:00" });

/** Kim and Lee answer the tickets, in turn, and by the end of a working day, with an answer to start from. */
const addSupport = Effect.fnUntraced(function* ({ country, timeZone }: Business) {
  const support = yield* Queues.Queues.use((queues) =>
    queues.create({
      name: "Support",
      members: Array.map([Demo.kim, Demo.lee], ({ type, id }) => ({ type, id })),
      assignment: "in-turn",
    }),
  );
  yield* TicketRouting.TicketRouting.use((routing) =>
    routing.configure({ defaultQueueId: Option.some(support.id) }),
  );
  yield* TicketTargets.TicketTargets.use((targets) =>
    targets.configure({
      hours: new BusinessHours.BusinessHours({
        timeZone,
        openings: [opening(1), opening(2), opening(3), opening(4), opening(5)],
        holidays: Option.some({ country: Country.CountryCode.make(country) }),
      }),
      targets: [
        {
          name: "Urgent",
          when: { priorities: ["urgent"] },
          firstResponse: 60,
          resolution: 480,
          warnBefore: 15,
        },
        { name: "Everything", when: {}, firstResponse: 480, resolution: 2400, warnBefore: 60 },
      ],
    }),
  );
  yield* CannedResponses.CannedResponses.use((responses) =>
    responses.create({
      name: "We have your request",
      body: "Hi {{requesterName}},\n\nWe have your request, {{ticketNumber}}, and are looking into it.",
    }),
  );
});

const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });

const add = Effect.fn("Seed.add")(function* () {
  yield* Effect.forEach(businesses, addCompany, { concurrency: 1, discard: true });
  const products = yield* Effect.forEach(range, addProduct, { concurrency: 1 });
  const parties = yield* addParties();
  const staff = yield* addStaff();
  yield* addTerms(parties.supplierId, products);
  yield* addFinance();
  yield* Dimensions.Dimensions.use((dimensions) =>
    Effect.forEach(Dimension.standard, dimensions.create, { concurrency: 1, discard: true }),
  );
  yield* Effect.forEach(
    businesses,
    (business) =>
      setUp(business, products, parties).pipe(
        Effect.andThen(addBooks(business)),
        Effect.andThen(stock(business, products)),
        Effect.andThen(employ(staff)),
        Effect.andThen(addSupport(business)),
        Tenancy.withCompany(business.id),
      ),
    { concurrency: 1, discard: true },
  );
  yield* Effect.log("Added the demo tenant");
});

/** Adds the demo tenant, as Ana, to a database that does not have it. */
export const run = Company.get(Demo.australia).pipe(
  Effect.asVoid,
  Effect.catchTag("NotFound", () => add()),
  Authorization.withActor(),
  Auth.Authorizer.CurrentPrincipal.provide(Demo.ana),
  Tenancy.withTenant(Demo.tenantId),
);
