import * as LookUp from "../../src/LookUp.ts";
import * as InvoicingLink from "../../src/receivables/InvoicingLink.ts";
import * as ReceivableStorage from "../../src/receivables/Receivables.ts";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as PaymentsLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as PaymentsSalesLink from "@thomasfosterau/effect-biz/receivables/SalesLink";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as SalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import * as SalesInvoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as LedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import type * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { day, money, percent } from "../../../core/tests/catalogue/fixtures.ts";
import * as Sales from "../sales/fixtures.ts";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as Invoicing from "../../src/invoicing/Invoicing.ts";
import * as SqlAccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as SqlPaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import * as SalesProvider from "../../src/sales/Sales.ts";
import * as Tax from "../../src/tax/Tax.ts";
import type { Database } from "../databases.ts";

/** An extension of the host's. */
export const Project = Extension.make({
  entity: Invoice.ENTITY,
  namespace: "acme.project",
  schema: Schema.Struct({ code: Schema.String }),
});

const catalogues: Authorization.ModelOptions["catalogues"] = [
  Parties.actions,
  Profiles.customerActions,
  Products.actions,
  PriceLists.actions,
  PriceListItems.actions,
  Pricing.actions,
  PaymentTerms.actions,
  TaxCodes.actions,
  TaxSettings.actions,
  Invoices.actions,
  CreditNotes.actions,
  SalesOrders.actions,
  SalesInvoicing.actions,
  SalesReturns.actions,
  Accounts.actions,
  AccountMappings.actions,
  Journals.actions,
  Balances.actions,
  Periods.actions,
];

const { eq, isType } = Auth.Policy;

const permit = (
  name: string,
  principal: Auth.Entity.EntityRef,
  entityTypes: ReadonlyArray<string>,
) =>
  Array.map(entityTypes, (entityType) =>
    Auth.Policy.permit({
      id: `${name}-${entityType}`,
      principal: eq(principal),
      resource: isType(entityType),
    }),
  );

const typesOf = Array.map(({ entityType }: { readonly entityType: string }) => entityType);

/** Ana does everything; Lee writes invoices but raises none, and sees no tax code or payment term. */
const policies = [
  ...Array.flatMap([LedgerLink.NAME, PaymentsLink.NAME], (name) =>
    Array.map(
      [
        Invoices.actions.action("read"),
        CreditNotes.actions.action("read"),
        AccountMappings.actions.action("read"),
        Accounts.actions.action("read"),
        Journals.actions.action("list"),
        Journals.actions.action("record"),
      ],
      (id) =>
        Auth.Policy.permit({
          id: `${name}-${id}`,
          principal: eq(Auth.System.ref(name)),
          action: eq(Auth.Entity.ref("Action", id)),
        }),
    ),
  ),
  ...Array.map(
    [
      SalesOrders.actions.action("read"),
      SalesInvoicing.actions.action("record"),
      SalesInvoicing.actions.action("request"),
      Parties.actions.action("read"),
      ...Array.map(["create", "raise", "read", "list", "issue", "archive"] as const, (verb) =>
        Invoices.actions.action(verb),
      ),
      ...Array.map(["read", "list"] as const, (verb) => SalesReturns.actions.action(verb)),
      ...Array.map(["create", "raise", "read", "list", "issue"] as const, (verb) =>
        CreditNotes.actions.action(verb),
      ),
    ],
    (id) =>
      Auth.Policy.permit({
        id: `sales-link-${id}`,
        principal: eq(Auth.System.ref(SalesLink.NAME)),
        action: eq(Auth.Entity.ref("Action", id)),
      }),
  ),
  ...Array.map(
    [
      SalesOrders.actions.action("read"),
      SalesOrders.actions.action("record-payment"),
      Invoices.actions.action("read"),
      Invoices.actions.action("list"),
      CreditNotes.actions.action("list"),
    ],
    (id) =>
      Auth.Policy.permit({
        id: `payments-sales-link-${id}`,
        principal: eq(Auth.System.ref(PaymentsSalesLink.NAME)),
        action: eq(Auth.Entity.ref("Action", id)),
      }),
  ),
  ...permit("ana", Auth.Entity.ref("User", "ana"), typesOf(catalogues)),
  ...permit(
    "lee",
    Auth.Entity.ref("User", "lee"),
    typesOf([Parties.actions, Invoices.actions, CreditNotes.actions]),
  ),
  Auth.Policy.forbid({
    id: "lee-raises-none",
    principal: eq(Auth.Entity.ref("User", "lee")),
    action: eq(Auth.Entity.ref("Action", Invoices.actions.action("raise"))),
  }),
  // Kim writes credit notes, and sees no invoice.
  ...permit("kim", Auth.Entity.ref("User", "kim"), typesOf([CreditNotes.actions])),
  ...LookUp.policies([
    Invoicing.lookUp,
    Catalogue.lookUp,
    SalesProvider.lookUp,
    ReceivableStorage.lookUp,
    InvoicingLink.lookUp,
  ]),
];

const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies,
    model: Authorization.model({ principals: ["User", Auth.System.entityType], catalogues }),
  }),
);

const modules = [
  Foundation.module,
  PartyDirectory.module,
  Catalogue.module,
  Tax.module,
  SqlPaymentTerms.module,
  Invoicing.module,
  SalesProvider.module,
  Ledger.module,
  SqlAccountMappings.module,
];

/** Everything beneath invoicing, kept in a database. */
const beneath = <E>(database: Layer.Layer<Database, E>) =>
  Taxes.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Tax.layer,
        SqlPaymentTerms.layer,
        Catalogue.layer({ rounding: "half-from-zero" }).pipe(
          Layer.provideMerge(PartyDirectory.layer),
        ),
      ),
    ),
    Layer.provide([InventoryUsage.layerNone, ProductCosts.layerNone]),
    Layer.provideMerge(
      Layer.mergeAll(authorizer, EventRecorder.layer, ExchangeRate.layer(Sales.rates)),
    ),
    Layer.provideMerge(Layer.mergeAll(SqlNumberSequences.layer, SqlOutbox.layer())),
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(Layer.effectDiscard(Effect.orDie(Migrator.run(modules)))),
    Layer.provideMerge(database),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provideMerge(Extension.layer([Project])),
  );

/** Invoicing for a host that posts nothing. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Invoicing.layer.pipe(
    Layer.provide(InvoicePostings.layerNone),
    Layer.provideMerge(beneath(database)),
  );

/** Invoicing beside sales, in the same database. */
export const servicesWithSales = <E>(database: Layer.Layer<Database, E>) =>
  SalesProvider.layer.pipe(
    Layer.provideMerge(Sales.ports),
    Layer.provideMerge(servicesOn(database)),
  );

/** Invoicing that is posted to a ledger in the same database, and what else is posted there. */
export const servicesWithLedger = <E>(
  database: Layer.Layer<Database, E>,
  needs: ReadonlyArray<AccountMapping.Need> = [],
  posters: ReadonlyArray<WaitingPostings.Poster> = [],
) =>
  Invoicing.layer.pipe(
    Layer.provide(LedgerLink.layerPostings),
    Layer.provideMerge(SqlAccountMappings.layer.pipe(Layer.provideMerge(Ledger.layer))),
    Layer.provide(PostingNeeds.layer(Array.flatten([LedgerLink.needs, TaxAccounts.needs, needs]))),
    Layer.provide(WaitingPostings.layer([LedgerLink.poster, ...posters])),
    Layer.provideMerge(beneath(database)),
  );

/** Runs a case as Ana, for a new company that numbers its invoices and journals. */
export const inCompany = Sales.inCompanyWith([
  ["INV", Invoice.documentType],
  ["CN", CreditNote.documentType],
  ["J", Journal.documentType],
  ...Sales.numbered,
]);

/** The company's tax code for sales, at 10% since 1960, which it gives to every line. */
export const withTax = Effect.fnUntraced(function* () {
  const codes = yield* TaxCodes.TaxCodes;
  const settings = yield* TaxSettings.TaxSettings;
  const { id } = yield* codes.create({
    code: "GST",
    name: "GST on sales",
    use: "sales",
    kind: "taxable",
    rates: [{ from: day("1960-01-01"), percentage: percent("10") }],
  });
  yield* settings.configure({ rules: [{ use: "sales", taxCodeId: id }] });

  return id;
});

/** A line for some work that the catalogue does not have. */
export const workFor = (amount: string, currency = Sales.AUD) => ({
  description: "Installation",
  amount: money(amount, currency),
});

/** An invoice that was issued. */
export const issuedTo = Effect.fnUntraced(function* (
  customerId: Party.PartyId,
  lines: Invoice.CreateInput["lines"] = [workFor("100")],
  date?: Invoice.IssueInput,
) {
  const invoices = yield* Invoices.Invoices;
  const { id } = yield* invoices.create({ customerId, lines });
  return yield* invoices.issue(id, date);
});

/** A credit note that was issued: for all that is left of the invoice, unless it is given lines. */
export const creditedFor = Effect.fnUntraced(function* (
  invoiceId: Invoice.InvoiceId,
  lines?: CreditNote.Lines,
  date?: Invoice.IssueInput,
) {
  const creditNotes = yield* CreditNotes.CreditNotes;
  const { id } = yield* creditNotes.create({ invoiceId, ...(lines !== undefined && { lines }) });
  return yield* creditNotes.issue(id, date);
});

/** What something is refused with. */
export const refusalOf: <A, E extends BizError.BizError, R>(
  call: Effect.Effect<A, E, R>,
) => Effect.Effect<string, never, R> = Sales.refusalOf;
