/** Works out the lines of new documents: what a supplier sells, in which unit and for how much. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as SupplierProductRepository from "@thomasfosterau/effect-biz/catalogue/SupplierProductRepository";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import {
  fine,
  lineTotal,
  Orders,
  violation,
} from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";

/** What of an order its lines depend on. */
export type Header = Pick<
  PurchaseOrder.PurchaseOrder,
  "supplierId" | "currency" | "orderedOn" | "deliverTo"
>;

/** A supplier, and the terms a company buys from them on. */
export interface Supplier {
  readonly id: Party.PartyId;
  readonly profile: Option.Option<Profile.SupplierProfile>;
}

/** What there is to buy, and how it is counted. */
export interface Catalogue {
  readonly units: Unit.Units;
  readonly productOf: (
    variantId: Product.VariantId,
  ) => Result.Result<Product.Product, BizError.NotFound | BizError.BusinessRuleViolation>;
}

/** What there is of a line before it is priced. */
type Bought = Pick<
  PurchaseOrder.OrderLine,
  "supplierProductId" | "supplierSku" | "quantity" | "contents" | "unitPrice" | "expectedOn"
>;

const dependencies = Effect.all(
  {
    products: Effect.service(ProductRepository.ProductRepository),
    units: Effect.service(UnitRepository.UnitRepository),
    terms: Effect.service(SupplierProductRepository.SupplierProductRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

/** How a line arrives: only goods go straight to a customer, and only what is stocked to inventory. */
const kindOf = (
  deliverTo: Header["deliverTo"],
  product: Option.Option<Product.Product>,
  sales: PurchaseOrder.OrderLine["sales"],
): PurchaseOrder.Kind => {
  const isToCustomer = Option.isSome(Document.receiverOf(deliverTo));
  const kind = Option.map(product, (each) => each.kind);
  if (isToCustomer && (Option.isNone(kind) ? Option.isSome(sales) : kind.value !== "service")) {
    return "dropship";
  }
  return Option.contains(kind, "stocked") ? "goods" : "direct";
};

/** What one of a unit holds, in the product's base unit. */
const contentsOf = (
  { units }: Catalogue,
  product: Product.Product,
  unit: Quantity.UnitCode,
  terms: Option.Option<SupplierProduct.SupplierProduct>,
): Result.Result<Quantity.Quantity, BizError.BusinessRuleViolation> => {
  const packaging = Option.match(terms, {
    onNone: () => product,
    onSome: (each) => SupplierProduct.packagingOf(each, product),
  });
  return Result.fromOption(
    Option.flatMap(
      Unit.ratio(units, unit, product.baseUnit, packaging),
      ({ numerator, denominator }) =>
        Option.map(
          Decimal.divide(numerator, denominator, fine(12)),
          (amount) => new Quantity.Quantity({ amount, unit: product.baseUnit }),
        ),
    ),
    () => Unit.undefinedConversion(unit, product.baseUnit),
  );
};

const orElseIn = (
  days: Option.Option<number>,
  { profile }: Supplier,
  on: CalendarDate.CalendarDate,
) =>
  Option.map(
    Option.orElse(days, () => Option.flatMap(profile, ({ leadTimeDays }) => leadTimeDays)),
    (each) => CalendarDate.addDays(on, each),
  );

/** Refuses a product that is not to be bought. */
const purchasable = (
  { productOf }: Catalogue,
  variantId: Product.VariantId,
): ReturnType<Catalogue["productOf"]> =>
  Result.flatMap(productOf(variantId), (product) =>
    product.status === "active" &&
    product.isPurchasable &&
    !Audit.isArchived(product) &&
    !Array.some(product.variants, ({ id, isRetired }) => id === variantId && isRetired)
      ? Result.succeed(product)
      : Result.fail(
          violation("not-purchasable", "The product is not to be bought", {
            productId: product.id,
          }),
        ),
  );

/** The first offer there is among some terms, each in its own currency. */
const firstOffer = (
  catalogue: Catalogue,
  product: Product.Product,
  among: ReadonlyArray<SupplierProduct.SupplierProduct>,
  request: SupplierProduct.OfferRequest,
) =>
  Result.map(
    Result.all(
      Array.map(among, (each) =>
        Result.map(
          SupplierProduct.offerOf(each, product, catalogue.units, request),
          Option.map((offer) => ({ offer, terms: each })),
        ),
      ),
    ),
    (offers) => Array.head(Array.getSomes(offers)),
  );

/** Refuses to send a customer another quantity than what they bought. */
const checkExact = (
  catalogue: Catalogue,
  product: Product.Product,
  { quantity: wanted }: Orders.Wanted,
  { quantity, contents }: Bought,
) =>
  Result.flatMap(contentsOf(catalogue, product, wanted.unit, Option.none()), (each) => {
    const asked = BigDecimal.multiply(wanted.amount, each.amount);
    return Option.exists(contents, ({ amount }) =>
      BigDecimal.equals(asked, BigDecimal.multiply(quantity.amount, amount)),
    )
      ? Result.void
      : Result.fail(
          violation("not-sold-exactly", "The supplier does not sell exactly that much", {
            productId: product.id,
          }),
        );
  });

/** What drafts lines, over the layer's services. */
export const makeDrafting = Effect.map(
  dependencies,
  ({ products, units, terms, parties, profiles, ids }) => {
    const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
      Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

    const survivor = (id: Party.PartyId) =>
      Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id);

    /** A destination, with the party that a customer is now. */
    const destination = Effect.fnUntraced(function* (to: Document.Destination) {
      const settled: Document.Destination = Predicate.isTagged(to, "Customer")
        ? { ...to, partyId: yield* survivor(to.partyId) }
        : to;

      return settled;
    });

    const profileOf = ({ id: companyId }: Company.Company, supplierId: Party.PartyId) =>
      profiles.suppliers.get(Profile.profileIdOf(companyId, supplierId)).pipe(
        Effect.asSome,
        Effect.catchTag("NotFound", () => Effect.succeedNone),
      );

    /** A supplier that may be bought from. */
    const supplierOf = Effect.fnUntraced(function* (company: Company.Company, id: Party.PartyId) {
      const party = yield* PartyRepository.survivorOf(parties, id);
      if (Audit.isArchived(party)) {
        return yield* violation("supplier-archived", "Nothing new is bought of them", {
          supplierId: party.id,
        });
      }
      const supplier: Supplier = { id: party.id, profile: yield* profileOf(company, party.id) };

      return supplier;
    });

    /** The products of some variants, and every unit. */
    const catalogueOf = Effect.fnUntraced(function* (variantIds: ReadonlyArray<Product.VariantId>) {
      const wanted = Array.dedupe(variantIds);
      const added = yield* everyPage((request) => units.find({}, request)).pipe(
        Effect.catchTag("ValidationError", Effect.die),
      );
      const found = Array.isReadonlyArrayNonEmpty(wanted)
        ? yield* everyPage((request) =>
            products.find({ variantIds: wanted, archived: "include" }, request),
          ).pipe(Effect.catchTag("ValidationError", Effect.die))
        : [];

      return {
        units: Unit.unitsOf(added),
        productOf: (variantId) =>
          Result.fromOption(
            Array.findFirst(found, ({ variants }) =>
              Array.some(variants, ({ id }) => id === variantId),
            ),
            () => new BizError.NotFound({ entity: "Variant", id: variantId }),
          ),
      } satisfies Catalogue;
    });

    /** Suppliers' terms for a variant, or one supplier's, those to turn to first ahead. */
    const termsFor = (variantId: Product.VariantId, supplierId?: Party.PartyId) =>
      everyPage((request) =>
        terms.find({ eq: { variantId, ...(supplierId !== undefined && { supplierId }) } }, request),
      ).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map((found) => Array.sort(found, SupplierProduct.Rank)),
      );

    /** The best offer of anybody who may be bought from, in a currency or in each supplier's own. */
    const bestOffer = Effect.fnUntraced(function* (
      company: Company.Company,
      catalogue: Catalogue,
      variantId: Product.VariantId,
      {
        quantity,
        currency,
        on,
        supplierId,
      }: {
        readonly quantity: Quantity.Quantity;
        readonly currency?: Currency.CurrencyCode;
        readonly on: CalendarDate.CalendarDate;
        readonly supplierId?: Party.PartyId;
      },
    ) {
      const product = yield* Effect.fromResult(purchasable(catalogue, variantId));
      const offerOf = Effect.fnUntraced(function* (each: SupplierProduct.SupplierProduct) {
        const party = yield* PartyRepository.survivorOf(parties, each.supplierId);
        if (Audit.isArchived(party)) return Option.none();
        const profile = yield* profileOf(company, party.id);
        const found = yield* Effect.fromResult(
          firstOffer(catalogue, product, [each], {
            variantId,
            quantity,
            currency: currency ?? currencyOf(company, profile),
            on,
          }),
        );

        return Option.map(found, ({ offer }) => ({
          ...offer,
          supplierId: party.id,
          expectedOn: orElseIn(each.leadTimeDays, { id: party.id, profile }, on),
          leadTimeDays: Option.orElse(each.leadTimeDays, () =>
            Option.flatMap(profile, ({ leadTimeDays }) => leadTimeDays),
          ),
        }));
      });
      const offers = yield* Effect.forEach(yield* termsFor(variantId, supplierId), offerOf, {
        concurrency: 1,
      });

      return Array.head(Array.getSomes(offers));
    });

    /** What of a variant a supplier sells, on their terms or at the price given. */
    const boughtOf = Effect.fnUntraced(function* (
      catalogue: Catalogue,
      supplier: Supplier,
      { currency, orderedOn: on }: Header,
      wanted: Orders.Wanted & { readonly variantId: Product.VariantId },
      product: Product.Product,
    ) {
      const { variantId, quantity, fallbackPrice } = wanted;
      const known = yield* termsFor(variantId, supplier.id);
      const offered =
        wanted.unitPrice === undefined
          ? yield* Effect.fromResult(
              firstOffer(catalogue, product, known, { variantId, quantity, currency, on }),
            )
          : Option.none();
      if (Option.isSome(offered)) {
        const { offer, terms: used } = offered.value;
        return {
          supplierProductId: Option.some(used.id),
          supplierSku: used.supplierSku,
          quantity: offer.quantity,
          contents: Option.some(
            yield* Effect.fromResult(
              contentsOf(catalogue, product, offer.quantity.unit, Option.some(used)),
            ),
          ),
          unitPrice: offer.unitPrice,
          expectedOn: orElseIn(used.leadTimeDays, supplier, on),
        } satisfies Bought;
      }
      const unitPrice =
        wanted.unitPrice ?? (fallbackPrice?.currency === currency ? fallbackPrice : undefined);
      if (unitPrice === undefined) {
        return yield* violation("no-price", "The supplier has no price for it in that currency", {
          variantId,
          currency,
        });
      }

      const used = Array.findFirst(known, ({ unit }) => unit === quantity.unit);
      return {
        supplierProductId: Option.map(used, ({ id }) => id),
        supplierSku: Option.flatMap(
          Option.orElse(used, () => Array.head(known)),
          ({ supplierSku }) => supplierSku,
        ),
        quantity,
        contents: Option.some(
          yield* Effect.fromResult(contentsOf(catalogue, product, quantity.unit, used)),
        ),
        unitPrice,
        expectedOn: orElseIn(
          Option.flatMap(
            Option.orElse(used, () => Array.head(known)),
            ({ leadTimeDays }) => leadTimeDays,
          ),
          supplier,
          on,
        ),
      } satisfies Bought;
    });

    /** A new line of an order. */
    const lineOf = Effect.fnUntraced(function* (
      { rounding }: Company.Company,
      catalogue: Catalogue,
      supplier: Supplier,
      header: Header,
      wanted: Orders.Wanted,
    ) {
      const { variantId, unitPrice, freight } = wanted;
      const sales = Option.fromUndefinedOr(wanted.sales);
      yield* Effect.fromResult(Orders.checkCurrency(header, [unitPrice, freight]));
      const product =
        variantId === undefined
          ? Option.none<Product.Product>()
          : Option.some(yield* Effect.fromResult(purchasable(catalogue, variantId)));
      const kind = kindOf(header.deliverTo, product, sales);
      let bought: Bought;
      if (variantId === undefined || Option.isNone(product)) {
        const price = unitPrice ?? wanted.fallbackPrice;
        if (price === undefined || price.currency !== header.currency) {
          return yield* violation("no-price", "It has no price in the order's currency", {
            currency: header.currency,
          });
        }
        bought = {
          supplierProductId: Option.none(),
          supplierSku: Option.none(),
          quantity: wanted.quantity,
          contents: Option.none(),
          unitPrice: price,
          expectedOn: orElseIn(Option.none(), supplier, header.orderedOn),
        };
      } else {
        bought = yield* boughtOf(
          catalogue,
          supplier,
          header,
          { ...wanted, variantId },
          product.value,
        );
        if (kind === "dropship" && Option.isSome(sales)) {
          yield* Effect.fromResult(checkExact(catalogue, product.value, wanted, bought));
        }
      }

      const priced = {
        ...bought,
        discount: Option.fromUndefinedOr(wanted.discount),
        freight: Option.fromUndefinedOr(freight),
      };
      return new PurchaseOrder.OrderLine({
        ...priced,
        id: yield* generate(PurchaseOrder.LineId),
        kind,
        variantId: Option.fromUndefinedOr(variantId),
        productId: Option.map(product, ({ id }) => id),
        description: Option.match(product, {
          onNone: () => wanted.description ?? "",
          onSome: ({ name }) => name,
        }),
        note: Option.fromUndefinedOr(wanted.note),
        cancelled: Decimal.zero,
        total: lineTotal(priced, rounding.mode),
        taxCategory: Option.orElse(Option.fromUndefinedOr(wanted.taxCategory), () =>
          Option.flatMap(product, ({ taxCategory }) => taxCategory),
        ),
        expectedOn: Option.orElse(
          Option.fromUndefinedOr(wanted.expectedOn),
          () => bought.expectedOn,
        ),
        received: Decimal.zero,
        held: Decimal.zero,
        rejected: Decimal.zero,
        billed: Decimal.zero,
        billedAmount: Money.make(Decimal.zero, header.currency),
        requisition: Option.fromUndefinedOr(wanted.requisition),
        sales,
      });
    });

    return {
      generate,
      survivor,
      destination,
      supplierOf,
      catalogueOf,
      purchasable,
      termsFor,
      bestOffer,
      /** New lines of an order. */
      linesOf: Effect.fnUntraced(function* (
        company: Company.Company,
        supplier: Supplier,
        header: Header,
        wanted: ReadonlyArray<Orders.Wanted>,
      ) {
        const catalogue = yield* catalogueOf(
          Array.flatMap(wanted, ({ variantId }) => (variantId === undefined ? [] : [variantId])),
        );
        return yield* Effect.forEach(
          wanted,
          (each) => lineOf(company, catalogue, supplier, header, each),
          { concurrency: 1 },
        );
      }),
      /** Some lines as they arrive at another destination. */
      redirected: Effect.fnUntraced(function* (
        lines: ReadonlyArray<PurchaseOrder.OrderLine>,
        deliverTo: Header["deliverTo"],
      ) {
        const { productOf } = yield* catalogueOf(
          Array.flatMap(lines, ({ variantId }) => Option.toArray(variantId)),
        );

        return Array.map(
          lines,
          (line) =>
            new PurchaseOrder.OrderLine({
              ...fieldsOf(line),
              kind: kindOf(
                deliverTo,
                Option.flatMap(line.variantId, (id) => Result.getSuccess(productOf(id))),
                line.sales,
              ),
            }),
        );
      }),
    };
  },
);

/** The currency a company pays a supplier in, unless told otherwise. */
export const currencyOf = (
  { baseCurrency }: Company.Company,
  profile: Supplier["profile"],
): Currency.CurrencyCode =>
  Option.getOrElse(
    Option.flatMap(profile, ({ currency }) => currency),
    () => baseCurrency,
  );
