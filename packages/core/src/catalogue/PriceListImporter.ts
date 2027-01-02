/**
 * Brings price lists and the prices on them in from files.
 *
 * See {@link priceLists} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as PartyImporter from "../party/PartyImporter.js";
import * as Percentage from "../Percentage.js";
import type * as Quantity from "../Quantity.js";
import type * as Audience from "./Audience.js";
import * as Category from "./Category.js";
import * as CategoryImporter from "./CategoryImporter.js";
import { Amount, countTo, type Has, validityIssues, validityOf } from "./internal/importing.js";
import * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";
import * as PriceListItems from "./PriceListItems.js";
import * as PriceLists from "./PriceLists.js";
import * as Product from "./Product.js";
import * as ProductImporter from "./ProductImporter.js";
import * as Products from "./Products.js";

/** What {@link priceLists} is known by. */
export const NAME = "catalogue.price-lists";

/** What {@link prices} is known by. */
export const PRICES = "catalogue.prices";

const { fields } = PriceList.CreateInput;

const Name = Schema.Trimmed.check(Schema.isNonEmpty());

const ListCells = Schema.Struct({
  id: Schema.NonEmptyString,
  name: fields.name,
  currency: fields.currency,
  isTaxInclusive: Importer.YesOrNo,
  validFrom: Schema.optionalKey(CalendarDate.CalendarDate),
  validUntil: Schema.optionalKey(CalendarDate.CalendarDate),
  customer: Schema.optionalKey(Schema.NonEmptyString),
  groups: Schema.optionalKey(Importer.several(Name)),
  channels: Schema.optionalKey(Importer.several(Name)),
  priority: Schema.optionalKey(countTo(Number.MAX_SAFE_INTEGER)),
  base: Schema.optionalKey(Schema.NonEmptyString),
  adjustment: Schema.optionalKey(Decimal.Decimal),
});

type ListCells = typeof ListCells.Type;

const percent = (value: BigDecimal.BigDecimal) => new Percentage.Percentage({ value });

const ListRow = ListCells.check(
  Schema.makeFilter(
    (row) => [
      ...validityIssues(row),
      ...(row.adjustment === undefined || Schema.is(PriceList.Adjustment)(percent(row.adjustment))
        ? []
        : [{ path: ["adjustment"], issue: "No more than all of a price comes off it" }]),
      ...(row.adjustment !== undefined && row.base === undefined
        ? [{ path: ["base"], issue: "An adjustment is of another list's prices" }]
        : []),
    ],
    {
      identifier: "PriceListCells",
      title: "Price list",
      description: "What a price list is for, which fits together",
      expected: "columns that fit together",
    },
  ),
);

/** The ids of what a row names. */
interface ListIds {
  readonly customer: Option.Option<Party.PartyId>;
  readonly base: Option.Option<PriceList.PriceListId>;
}

const baseOf = ({ adjustment = Decimal.zero }: ListCells, { base }: ListIds) =>
  Option.map(base, (priceListId) => ({ priceListId, adjustment: percent(adjustment) }));

/** Whom a row says that a list is for, over whom it was where the file has no column. */
const audienceOf = (
  row: ListCells,
  { customer }: ListIds,
  before: Audience.Audience,
  has: Has<ListCells>,
): Audience.AudienceInput => ({
  // Those who were added by hand stay beside the one that a row names.
  customerIds:
    Option.isSome(customer) || !has("customer")
      ? Array.union(before.customerIds, Option.toArray(customer))
      : [],
  groups: has("groups") ? (row.groups ?? []) : before.groups,
  channels: has("channels") ? (row.channels ?? []) : before.channels,
});

const nobody: Audience.Audience = { customerIds: [], groups: [], channels: [] };

/**
 * The current company's price lists, each under an `id`, with its `name`, its
 * `currency` and whether its prices include tax, `isTaxInclusive`.
 *
 * - `customer` is one that it is for, by the `id` that
 *   `../party/PartyImporter` brought them in under, and `groups` the groups of
 *   customers that it is for, as their profiles name them: `wholesale; trade`.
 *   **A list with neither is for everybody.**
 * - `channels` are where it holds: `web`.
 * - It holds from `validFrom` until `validUntil`, both included.
 * - `priority` says which of two is looked at first, the lowest.
 * - `base` is the `id` of the list that it takes prices from where it has none,
 *   and `adjustment` how many percent more they are here: `-30`.
 *
 * {@link prices} brings in what is on them. A list's currency and tax never
 * change. It takes `price-list:create`, `price-list:read` and
 * `price-list:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PriceListImporter from "@thomasfosterau/effect-biz/catalogue/PriceListImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties`.
 * console.log(Effect.isEffect(PriceListImporter.priceLists)); // true
 * ```
 */
export const priceLists: Effect.Effect<Importer.Importer, never, PriceLists.PriceLists> =
  Importer.make({
    name: NAME,
    entity: PriceList.ENTITY,
    id: PriceList.PriceListId,
    scope: "company",
    row: ListRow,
    key: ["id"],
    references: Schema.Struct({
      customer: Importer.reference(PartyImporter.NAME, Party.PartyId),
      base: Importer.reference(NAME, PriceList.PriceListId),
    }),
    create: (row, ids) =>
      PriceLists.PriceLists.use((service) =>
        service.create({
          name: row.name,
          currency: row.currency,
          isTaxInclusive: row.isTaxInclusive,
          validity: validityOf(row),
          audience: audienceOf(row, ids, nobody, () => true),
          priority: row.priority ?? 0,
          ...Record.getSomes({ base: baseOf(row, ids) }),
        }),
      ).pipe(Effect.map(({ id }) => id)),
    update: Effect.fnUntraced(function* (id, row, ids, { has }) {
      const service = yield* PriceLists.PriceLists;
      const { currency, isTaxInclusive, audience } = yield* service.get(id);
      const issues = [
        ...(currency === row.currency ? [] : ["currency"]),
        ...(isTaxInclusive === row.isTaxInclusive ? [] : ["isTaxInclusive"]),
      ];
      if (Array.isReadonlyArrayNonEmpty(issues)) {
        return yield* BizError.invalid([issues[0]], "It never changes, as the prices are in it");
      }
      return yield* service.update(id, {
        name: row.name,
        audience: audienceOf(row, ids, audience, has),
        ...((has("validFrom") || has("validUntil")) && { validity: validityOf(row) }),
        ...Struct.pick(row, ["priority"]),
        ...(has("base") && { base: baseOf(row, ids) }),
      });
    }),
  });

const targets = ["variant", "product", "category"] as const;

const ways = ["price", "markup", "discount"] as const;

const PriceCells = Schema.Struct({
  priceList: Schema.NonEmptyString,
  variant: Schema.optionalKey(Schema.NonEmptyString),
  product: Schema.optionalKey(Schema.NonEmptyString),
  category: Schema.optionalKey(Schema.NonEmptyString),
  unit: Schema.optionalKey(PriceListItem.CreateInput.fields.unit),
  from: Schema.optionalKey(Amount),
  price: Schema.optionalKey(Amount),
  markup: Schema.optionalKey(Amount),
  discount: Schema.optionalKey(
    Amount.check(Schema.isLessThanOrEqualToBigDecimal(BigDecimal.fromBigInt(100n))),
  ),
});

type PriceCells = typeof PriceCells.Type;

const PriceRow = PriceCells.check(
  Schema.makeFilter(
    (row) => [
      ...(Array.countBy(targets, (field) => row[field] !== undefined) === 1
        ? []
        : [{ path: ["variant"], issue: "A price is of a variant, a product or a category" }]),
      ...(Array.countBy(ways, (field) => row[field] !== undefined) === 1
        ? []
        : [{ path: ["price"], issue: "It has a price, a markup or a discount" }]),
      ...(row.category !== undefined && row.unit === undefined
        ? [{ path: ["unit"], issue: "A category's prices need a unit" }]
        : []),
    ],
    {
      identifier: "PriceCells",
      title: "Price",
      description: "One price of one thing",
      expected: "one price of one thing",
    },
  ),
);

const PriceReferences = Schema.Struct({
  priceList: Importer.requiredReference(NAME, PriceList.PriceListId),
  variant: Importer.reference(ProductImporter.VARIANTS, Product.VariantId),
  product: Importer.reference(ProductImporter.NAME, Product.ProductId),
  category: Importer.reference(CategoryImporter.NAME, Category.CategoryId),
});

type PriceReferences = typeof PriceReferences.Type;

/** How a row gives its price, which is in the currency of its list. */
const pricingOf = Effect.fnUntraced(function* (row: PriceCells, id: PriceList.PriceListId) {
  if (row.markup !== undefined) {
    return PriceListItem.Pricing.make({ _tag: "CostPlus", markup: percent(row.markup) });
  }
  if (row.discount !== undefined) {
    return PriceListItem.Pricing.make({ _tag: "OffBase", discount: percent(row.discount) });
  }
  const { currency } = yield* PriceLists.PriceLists.use((service) => service.get(id));

  return PriceListItem.Pricing.make({
    _tag: "Fixed",
    price: Money.make(row.price ?? Decimal.zero, currency),
  });
});

/** The unit that a product is counted in, for a price that names none. */
const baseUnitOf = Effect.fnUntraced(function* ({ variant, product }: PriceReferences) {
  const service = yield* Products.Products;
  if (Option.isSome(product)) return (yield* service.get(product.value)).baseUnit;
  const { items } = yield* service.find({ variantIds: Option.toArray(variant) });
  return yield* Effect.fromOption(
    Option.map(Array.head(items), ({ baseUnit }) => baseUnit),
    () => BizError.invalid(["variant"], "Its product is archived"),
  );
});

/** What a row prices. */
const targetOf = (ids: PriceReferences) =>
  Effect.orDie(
    Effect.fromOption(
      Option.firstSomeOf(
        Array.map(targets, (targetKind) =>
          Option.map(ids[targetKind], (targetId: string) => ({ targetKind, targetId })),
        ),
      ),
    ),
  );

const Break = (from: BigDecimal.BigDecimal, pricing: PriceListItem.Pricing) => ({ from, pricing });

/** The breaks with this one in place of the one that starts at the same quantity, in order. */
const withBreak = (
  breaks: ReadonlyArray<PriceListItem.Break>,
  next: PriceListItem.Break,
): PriceListItem.Breaks =>
  Array.sortWith(
    Array.append(
      Array.filter(breaks, ({ from }) => !BigDecimal.equals(from, next.from)),
      next,
    ),
    ({ from }) => from,
    BigDecimal.Order,
  );

/** The item of a list for what a row prices, in a unit. */
const itemFor = Effect.fnUntraced(function* (
  priceListId: PriceList.PriceListId,
  target: { readonly targetKind: PriceListItem.TargetKind; readonly targetId: string },
  unit: Quantity.UnitCode,
) {
  const { items } = yield* PriceListItems.PriceListItems.use((service) =>
    service.find({ eq: { priceListId, ...target, unit } }, { limit: 1 }),
  );

  return Array.head(items);
});

const setPrice = Effect.fnUntraced(function* (row: PriceCells, ids: PriceReferences) {
  const service = yield* PriceListItems.PriceListItems;
  const target = yield* targetOf(ids);
  const unit = row.unit ?? (yield* baseUnitOf(ids));
  const next = Break(row.from ?? Decimal.zero, yield* pricingOf(row, ids.priceList));
  const stored = yield* itemFor(ids.priceList, target, unit);
  const { id } = yield* Option.match(stored, {
    onNone: () => service.create({ priceListId: ids.priceList, ...target, unit, breaks: [next] }),
    onSome: (item) => service.update(item.id, { breaks: withBreak(item.breaks, next) }),
  });

  return id;
});

/**
 * The prices on the lists that {@link priceLists} brought in: a row for each,
 * and for each quantity that one starts at.
 *
 * - `priceList` is the `id` of its list.
 * - It is the price of a `variant`, a `product` or a `category`, by the `id`
 *   that `./ProductImporter` or `./CategoryImporter` brought it in under.
 * - `unit` is what it is the price of one of: the unit that the product is
 *   counted in, by default.
 * - `from` is the least to buy for it, in that unit: any quantity by default.
 * - `price` is an amount in the list's currency. Otherwise `markup` is how many
 *   percent more than the cost, or `discount` how many percent less than on the
 *   list that this one is based on.
 *
 * A row replaces the price that the thing has from that quantity, whoever put
 * it there. One that a file leaves out stays. It takes `price-list:read`,
 * `price-list-item:list`, `price-list-item:create` and
 * `price-list-item:update`, and where a row has no unit `product:read` and
 * `product:list`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PriceListImporter from "@thomasfosterau/effect-biz/catalogue/PriceListImporter";
 *
 * // Give it to `Importer.layer`, beside `PriceListImporter.priceLists` and `ProductImporter.variants`.
 * console.log(Effect.isEffect(PriceListImporter.prices)); // true
 * ```
 */
export const prices: Effect.Effect<
  Importer.Importer,
  never,
  PriceListItems.PriceListItems | PriceLists.PriceLists | Products.Products
> = Importer.make({
  name: PRICES,
  entity: PriceListItem.ENTITY,
  id: PriceListItem.PriceListItemId,
  scope: "company",
  row: PriceRow,
  key: ["priceList", "variant", "product", "category", "unit", "from"],
  references: PriceReferences,
  create: setPrice,
  update: (_, row, ids) => setPrice(row, ids),
});
