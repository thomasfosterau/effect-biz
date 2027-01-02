import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as LookUp from "../../src/LookUp.ts";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Rate from "@thomasfosterau/effect-biz/Rate";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import type * as Dialect from "../../src/sql/Dialect.ts";
import type * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Catalogue from "../../src/catalogue/Catalogue.ts";
import * as SupplierCosts from "../../src/catalogue/SupplierCosts.ts";
import { AUD, day, decimal, unit } from "../../../core/tests/catalogue/fixtures.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";

export {
  tenant,
  otherTenant,
  company,
  unit,
  decimal,
  quantity,
  AUD,
  money,
  percent,
  day,
  show,
  as,
} from "../../../core/tests/catalogue/fixtures.ts";

/** An extension of the host's. */
export const Hazard = Extension.make({
  entity: Product.ENTITY,
  namespace: "acme.hazard",
  schema: Schema.Struct({ class: Schema.Literals(["flammable", "corrosive"]) }),
});

/** What inventory says there is, which a case sets. */
export class Stock extends Context.Service<
  Stock,
  Ref.Ref<HashMap.HashMap<Product.VariantId, BigDecimal.BigDecimal>>
>()("test/Stock") {}

const inventory = Layer.effect(
  InventoryUsage.InventoryUsage,
  Effect.map(Stock, (stock) =>
    InventoryUsage.InventoryUsage.of({
      hasStock: (ids) =>
        Effect.map(Ref.get(stock), (held) => Array.some(ids, (id) => HashMap.has(held, id))),
      available: () => Ref.get(stock),
    }),
  ),
).pipe(Layer.provideMerge(Layer.effect(Stock, Ref.make(HashMap.empty()))));

/** Sets how much there is of a variant. */
export const stocked = (id: Product.VariantId, amount: string) =>
  Stock.use((stock) => Ref.update(stock, HashMap.set(id, decimal(amount))));

/** The rates there are: 1.60 AUD to the US dollar from June 2026. */
const rates = [
  new ExchangeRate.ExchangeRate({
    from: Currency.make("USD"),
    to: AUD,
    rate: new Rate.Rate({ value: decimal("1.6") }),
    on: day("2026-06-01"),
    source: "RBA",
  }),
];

const catalogues = [
  Parties.actions,
  Profiles.customerActions,
  Units.actions,
  Categories.actions,
  Attributes.actions,
  Products.actions,
  SupplierProducts.actions,
  PriceLists.actions,
  PriceListItems.actions,
  DiscountRules.actions,
  Pricing.actions,
];

const { eq, isType } = Auth.Policy;

/** Ana does everything; Lee may do nothing. */
const policies = [
  ...Array.map(catalogues, ({ entityType }) =>
    Auth.Policy.permit({
      id: `ana-manages-${entityType}`,
      principal: eq(Auth.Entity.ref("User", "ana")),
      resource: isType(entityType),
    }),
  ),
  ...LookUp.policies([Catalogue.lookUp]),
];

const model = Authorization.model({ principals: ["User", Auth.System.entityType], catalogues });

/** Where a suite keeps its data. */
export type Stores =
  | Company.CompanyRepository
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | Outbox.Outbox
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer;

/** The catalogue's services over `stores`, with everything beneath them exposed, under the policies above or others. */
export const servicesOver = <E>(
  stores: Layer.Layer<Stores, E>,
  allowed: ReadonlyArray<Auth.Policy.DeclarativePolicy> = policies,
) =>
  Catalogue.layer({ rounding: "half-from-zero", otherCurrencies: "convert" }).pipe(
    Layer.provideMerge(PartyDirectory.layer),
    Layer.provideMerge(Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies: allowed, model }))),
    Layer.provide(
      Layer.merge(
        ExchangeRate.layer(rates),
        SupplierCosts.layer(new Rounding.RoundingPolicy({ mode: "half-even", scale: 6 })),
      ),
    ),
    Layer.provideMerge(Layer.merge(EventRecorder.layer, inventory)),
    Layer.provideMerge(stores),
    Layer.provideMerge(Layer.merge(Id.layerSequential, Localisation.layerDefault)),
    Layer.provide(Extension.layer([Hazard])),
  );

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** Creates an active product counted by the each, and gives it with its first variant. */
export const newProduct = Effect.fnUntraced(function* (
  name: string,
  input: Partial<Product.CreateInput> = {},
) {
  const products = yield* Products.Products;
  const { id } = yield* products.create({
    name,
    kind: input.kit === undefined ? "stocked" : "kit",
    baseUnit: unit("EA"),
    ...input,
  });
  const product = yield* products.activate(id);

  return { product, id, variantId: product.variants[0].id };
});

/** Creates a party that supplies things. */
export const newSupplier = Effect.fnUntraced(function* (legalName: string) {
  const parties = yield* Parties.Parties;
  const { id } = yield* parties.create({
    details: new Party.Organisation({ legalName, tradingNames: [] }),
    roles: ["supplier"],
  });

  return id;
});

/**
 * Takes every event of these types recorded for the tenant, a round at a
 * time: an aggregate's next event is claimable only once the last is dispatched.
 */
const take = Effect.fn("take")(function* (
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
    yield* take(name, types),
  );
});

/** The types of a module's events recorded for the tenant since the last call. */
export const takeEvents = (events: ReadonlyArray<{ readonly type: string }>) =>
  Effect.map(
    take(
      "test",
      Array.map(events, ({ type }) => type),
    ),
    Array.map(({ type }) => type.replace("catalogue.", "")),
  );

/** Handles every event a subscriber is for, recorded since the last call. */
export const handleAll = Effect.fn("handleAll")(function* (subscriber: Subscriber.Subscriber) {
  const events = yield* take(subscriber.name, subscriber.types);
  yield* Effect.forEach(events, subscriber.handle, { concurrency: 1, discard: true });
});

/** What each call is refused with (a rule by its code), or `"Accepted"`. */
export const refusalsOf = (
  calls: ReadonlyArray<
    Effect.Effect<
      unknown,
      BizError.BizError,
      Services | Parties.CallContext | Tenancy.CompanyContext
    >
  >,
) =>
  Effect.forEach(
    calls,
    Effect.match({
      onSuccess: () => "Accepted",
      onFailure: (error) => ("code" in error ? error.code : error._tag),
    }),
    { concurrency: 1 },
  );
