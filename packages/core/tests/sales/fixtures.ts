import { expect } from "vite-plus/test";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Address from "@thomasfosterau/effect-biz/Address";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import type * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import type * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as CustomerOrders from "@thomasfosterau/effect-biz/sales/CustomerOrders";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import type * as Line from "@thomasfosterau/effect-biz/sales/Line";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationRepository from "@thomasfosterau/effect-biz/sales/QuotationRepository";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesSettings from "@thomasfosterau/effect-biz/sales/SalesSettings";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderRepository from "@thomasfosterau/effect-biz/sales/SalesOrderRepository";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturnRepository from "@thomasfosterau/effect-biz/sales/SalesReturnRepository";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";
import * as Catalogue from "../catalogue/fixtures.ts";

export { AUD, day, decimal, money, quantity, show, unit } from "../catalogue/fixtures.ts";
const { AUD, day, decimal, money, quantity, unit, tenant } = Catalogue;

/** What the host's ports answer, which a case sets. */
export class Host extends Context.Service<
  Host,
  {
    /** Whether approvals are given. */
    readonly approval: Ref.Ref<"approved" | "pending">;
    /** What every customer owes, in Australian dollars. */
    readonly owed: Ref.Ref<string>;
  }
>()("test/Host") {}

const host = Layer.effect(
  Host,
  Effect.all(
    { approval: Ref.make<"approved" | "pending">("pending"), owed: Ref.make("0") },
    { concurrency: 1 },
  ),
);

/** What the host answers sales with. */
export const ports = Layer.mergeAll(
  Layer.effect(
    ApprovalGate.ApprovalGate,
    Effect.map(Host, ({ approval }) =>
      ApprovalGate.ApprovalGate.of({ check: () => Ref.get(approval) }),
    ),
  ),
  Layer.effect(
    CreditExposure.CreditExposure,
    Effect.map(Host, ({ owed }) =>
      CreditExposure.CreditExposure.of({
        receivable: () => Effect.map(Ref.get(owed), (amount) => money(amount)),
      }),
    ),
  ),
  // Ten per cent of whatever is categorised for it.
  Layer.succeed(
    TaxEstimates.TaxEstimates,
    TaxEstimates.TaxEstimates.of({
      estimate: ({ lines }) =>
        Effect.succeedSome(
          HashMap.fromIterable(
            Array.map(
              Array.filter(lines, ({ taxCategory }) => Option.contains(taxCategory, "gst")),
              ({ id, amount }) =>
                [
                  id,
                  Money.round(
                    Money.multiply(amount, decimal("0.1")),
                    new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
                  ),
                ] as const,
            ),
          ),
        ),
    }),
  ),
  Layer.succeed(SalesSettings.SalesSettings, {
    quotationDays: 30,
    largestDiscount: Option.some(new Percentage.Percentage({ value: decimal("20") })),
    restockingFee: Option.some(new Percentage.Percentage({ value: decimal("10") })),
  }),
).pipe(Layer.provideMerge(host));

/** An extension of the host's. */
export const Campaign = Extension.make({
  entity: Quotation.ENTITY,
  namespace: "acme.campaign",
  schema: Schema.Struct({ code: Schema.String }),
});

const catalogues = [
  Parties.actions,
  Profiles.customerActions,
  Units.actions,
  Products.actions,
  PriceLists.actions,
  PriceListItems.actions,
  DiscountRules.actions,
  Pricing.actions,
  Quotations.actions,
  SalesOrders.actions,
  Invoicing.actions,
  SalesReturns.actions,
];

const { eq, isType } = Auth.Policy;

/** Ana does everything; Lee sells, and may not set a price. */
const policies = [
  ...Array.map(catalogues, ({ entityType }) =>
    Auth.Policy.permit({
      id: `ana-manages-${entityType}`,
      principal: eq(Auth.Entity.ref("User", "ana")),
      resource: isType(entityType),
    }),
  ),
  ...Array.map(
    Array.flatMap(catalogues, ({ entityType, ids }) =>
      Array.map(ids, (id): readonly [string, string] => [entityType, id]),
    ).filter(([, id]) => !id.endsWith(":override-price")),
    ([entityType, id]) =>
      Auth.Policy.permit({
        id: `lee-${id}`,
        principal: eq(Auth.Entity.ref("User", "lee")),
        action: eq(Auth.Entity.ref("Action", id)),
        resource: isType(entityType),
      }),
  ),
];

const model = Authorization.model({ principals: ["User"], catalogues });

/** Where a suite keeps its data. */
export type Stores =
  | Catalogue.Stores
  | Company.CompanyRepository
  | NumberSequence.NumberSequences
  | NumberSequence.SequenceDefinitions
  | QuotationRepository.QuotationRepository
  | SalesOrderRepository.SalesOrderRepository
  | SalesReturnRepository.SalesReturnRepository;

/** One and a half Australian dollars to the US dollar, always. */
export const rates = [
  new ExchangeRate.ExchangeRate({
    from: Currency.make("USD"),
    to: AUD,
    rate: new Rate.Rate({ value: decimal("1.5") }),
    on: day("1960-01-01"),
    source: "RBA",
  }),
];

/** The sales services over `stores`, with everything beneath them exposed. */
export const servicesOver = <E>(stores: Layer.Layer<Stores, E>) =>
  Layer.mergeAll(
    Quotations.layer,
    SalesOrders.layer,
    Invoicing.layer,
    SalesReturns.layer,
    CustomerOrders.layerLastOrders,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Units.layer,
        Products.layer,
        Kits.layer,
        PriceLists.layer,
        PriceListItems.layer,
        DiscountRules.layer,
        Pricing.layer({ rounding: "half-from-zero" }),
        Parties.layer,
        Profiles.layer,
      ),
    ),
    Layer.provideMerge(ports),
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model }))),
    Layer.provide(
      Layer.merge(
        ExchangeRate.layer(rates),
        ProductCosts.layerSuppliers(new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 })),
      ),
    ),
    Layer.provide(InventoryUsage.layerNone),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provide(Extension.layer([Campaign])),
  );

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** Everything in memory. */
export const storesMemory = Layer.mergeAll(
  QuotationRepository.layerMemory,
  SalesOrderRepository.layerMemory,
  SalesReturnRepository.layerMemory,
  NumberSequence.layerMemory,
).pipe(Layer.provideMerge(Layer.merge(Company.layerMemory, Catalogue.storesMemory)));

/** Runs an effect as a user, for the tenant. */
export const asIn =
  (user: string, companyId: Tenancy.CompanyId) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withCompany(companyId),
      Tenancy.withTenant(tenant),
    );

const pattern = (prefix: string) => NumberSequence.Pattern.make(`${prefix}-{#}`);

/** The documents of sales that a company numbers, each with its prefix. */
export const numbered: ReadonlyArray<readonly [string, NumberSequence.DocumentType]> = [
  ["Q", Quotation.documentType],
  ["SO", SalesOrder.documentType],
  ["R", SalesReturn.documentType],
];

/** A company that numbers its documents, and sells what a case adds. */
const newCompany = Effect.fnUntraced(function* (documents: typeof numbered) {
  const { id } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  }).pipe(Effect.provideService(Identifier.IdentifierSchemes, Identifier.makeSchemes([])));
  yield* Effect.forEach(
    documents,
    ([prefix, documentType]) =>
      NumberSequence.define({ companyId: id, documentType, pattern: pattern(prefix) }),
    { concurrency: 1, discard: true },
  );

  return id;
});

/** Runs a case as Ana, for a new company that numbers these documents. */
export const inCompanyWith =
  (documents: typeof numbered) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.flatMap(newCompany(documents), (id) => asIn("ana", id)(self)).pipe(
      asIn("ana", Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
    );

/** Runs a case as Ana, for a new company. */
export const inCompany = inCompanyWith(numbered);

/** Runs part of a case as Lee, who may not set a price. */
export const asLee = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Tenancy.currentCompany, (id) => asIn("lee", id)(self));

/** Runs part of a case as Kim, whom the suites that need a third person say what they may do. */
export const asKim = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Tenancy.currentCompany, (id) => asIn("kim", id)(self));

/** An address in Sydney. */
const address = (line: string) =>
  new Address.Address({
    country: Country.CountryCode.make("AU"),
    lines: [line],
    locality: Option.some("Sydney"),
    subdivision: Option.some("NSW"),
    postcode: Option.some("2000"),
  });

/** Creates a customer who is billed and shipped to at one address. */
export const newCustomer = Effect.fnUntraced(function* (
  legalName: string,
  profile: Profile.CustomerInput = {},
) {
  const parties = yield* Parties.Parties;
  const profiles = yield* Profiles.Profiles;
  const { id } = yield* parties.create({
    details: new Party.Organisation({ legalName, tradingNames: [] }),
    roles: ["customer"],
    addresses: [
      { type: "billing", address: address(`${legalName}, billing`) },
      { type: "shipping", address: address(`${legalName}, shipping`) },
    ],
  });
  yield* profiles.setCustomerProfile(yield* Tenancy.currentCompany, id, profile);

  return id;
});

/** Creates a list of prices for everyone. */
export const newList = (currency = AUD, isTaxInclusive = false) =>
  PriceLists.PriceLists.use((lists) =>
    lists.create({ name: `Retail ${currency}`, currency, isTaxInclusive }),
  );

/** Creates an active product, and its price for each on a list unless there is none. */
export const newProduct = Effect.fnUntraced(function* (
  name: string,
  price: Option.Option<{ readonly list: PriceList.PriceList; readonly each: Money.Money }>,
  input: Partial<Product.CreateInput> = {},
) {
  const made = yield* Catalogue.newProduct(name, { taxCategory: "gst", ...input });
  if (Option.isSome(price)) {
    const items = yield* PriceListItems.PriceListItems;
    yield* items.create({
      priceListId: price.value.list.id,
      targetKind: "product",
      targetId: made.id,
      unit: unit("EA"),
      breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: price.value.each } }],
    });
  }

  return made;
});

/** The least of a shop: a customer, and a mug at 10 dollars on the price list. */
export const newShop = Effect.fnUntraced(function* () {
  const customerId = yield* newCustomer("Buyer Pty Ltd");
  const list = yield* newList();
  const price = (each: string) => Option.some({ list, each: money(each) });
  const mug = yield* newProduct("Mug", price("10"), { sku: "MUG" });

  return { customerId, list, price, mug };
});

/** A line for some of a variant. */
export const lineFor = (
  { variantId }: { readonly variantId: Product.VariantId },
  amount = "1",
  input: Partial<Line.LineInput> = {},
): Line.LineInput => ({ variantId, quantity: quantity(amount), ...input });

/** Hours of work that the catalogue does not have. */
export const hoursOf = (amount: string, price = "95"): Line.LineInput => ({
  description: "Installation",
  quantity: quantity(amount, "HUR"),
  unitPrice: money(price),
  taxCategory: "gst",
});

const takeAll = Effect.fnUntraced(function* (
  name: string,
  types: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyArray<DomainEvent.Envelope>, BizError.Unavailable, Outbox.Outbox> {
  const outbox = yield* Outbox.Outbox;
  const claims = yield* outbox.claimBatch({
    owner: "test",
    subscriptions: [{ name, types }],
    limit: 500,
    leaseFor: "1 minute",
  });
  if (!Array.isReadonlyArrayNonEmpty(claims)) return [];
  yield* Effect.forEach(claims, outbox.markDispatched, { concurrency: 1, discard: true });

  return Array.appendAll(
    Array.map(claims, ({ envelope }) => envelope),
    yield* takeAll(name, types),
  );
});

/** Handles every event a subscriber is for, recorded since the last call, which it answers. */
export const handleAll = Effect.fnUntraced(function* (subscriber: Subscriber.Subscriber) {
  const events = yield* takeAll(subscriber.name, subscriber.types);
  yield* Effect.forEach(events, subscriber.handle, { concurrency: 1, discard: true });

  return events;
});

/** The events of these definitions recorded for the tenant since the last call. */
export const takeEvents = <A>(events: Readonly<Record<string, A>>) =>
  takeAll(
    "test",
    Array.filterMap(Record.values(events), (event) =>
      Schema.is(Schema.Struct({ type: Schema.String }))(event)
        ? Result.succeed(event.type)
        : Result.failVoid,
    ),
  );

/** What a call is refused with (a rule by its code), or `"Accepted"`. */
export const refusalOf = <A, E extends BizError.BizError, R>(call: Effect.Effect<A, E, R>) =>
  Effect.match(call, {
    onSuccess: () => "Accepted",
    onFailure: (error: BizError.BizError) => ("code" in error ? error.code : error._tag),
  });

/** An amount as text, without its currency. */
export const amountOf = ({ amount }: { readonly amount: BigDecimal.BigDecimal }) =>
  BigDecimal.format(amount);

/** A line of a document by its place. */
export const at = <L extends Line.Line | SalesOrder.OrderLine>(
  { lines }: { readonly lines: ReadonlyArray<L> },
  index: number,
): L => {
  const line = lines[index];
  return line === undefined ? expect.unreachable(`There is no line ${index}`) : line;
};

/** Some of a line shipping. */
export const ship = (
  { id }: Pick<SalesOrder.OrderLine, "id">,
  amount: string,
): SalesOrder.Movement => ({ kind: "shipped", lineId: id, quantity: decimal(amount) });

/** A confirmed order for some lines. */
export const newOrder = Effect.fnUntraced(function* (
  lines: ReadonlyArray<Line.LineInput>,
  customerId: Party.PartyId,
  input: Partial<SalesOrder.CreateInput> = {},
) {
  const orders = yield* SalesOrders.SalesOrders;
  const { id } = yield* orders.create({ customerId, lines, ...input });
  return yield* orders.confirm(id);
});
