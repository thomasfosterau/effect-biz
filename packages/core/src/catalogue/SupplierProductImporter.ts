/**
 * Brings in what suppliers sell, and for how much, from a file.
 *
 * See {@link supplierProducts} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as PartyImporter from "../party/PartyImporter.js";
import { Amount, countTo, over, validityIssues, validityOf } from "./internal/importing.js";
import * as Product from "./Product.js";
import * as ProductImporter from "./ProductImporter.js";
import * as SupplierProduct from "./SupplierProduct.js";
import * as SupplierProducts from "./SupplierProducts.js";
import * as Unit from "./Unit.js";

/** What {@link supplierProducts} is known by. */
export const NAME = "catalogue.supplier-products";

const { fields } = SupplierProduct.CreateInput;

const Cells = Schema.Struct({
  supplier: Schema.NonEmptyString,
  variant: Schema.NonEmptyString,
  supplierSku: fields.supplierSku,
  description: fields.description,
  unit: fields.unit,
  contents: Schema.optionalKey(Unit.PositiveDecimal),
  minimumQuantity: Schema.optionalKey(Unit.PositiveDecimal),
  multiple: Schema.optionalKey(Unit.PositiveDecimal),
  leadTimeDays: Schema.optionalKey(countTo(3650)),
  price: Schema.optionalKey(Amount),
  currency: Schema.optionalKey(Currency.CurrencyCode),
  validFrom: Schema.optionalKey(CalendarDate.CalendarDate),
  validUntil: Schema.optionalKey(CalendarDate.CalendarDate),
  isPreferred: Schema.optionalKey(Importer.YesOrNo),
  priority: Schema.optionalKey(countTo(Number.MAX_SAFE_INTEGER)),
});

type Cells = typeof Cells.Type;

const Row = Cells.check(
  Schema.makeFilter(
    (row) => [
      ...(row.price !== undefined && row.currency === undefined
        ? [{ path: ["currency"], issue: "A price needs a currency" }]
        : []),
      ...validityIssues(row),
    ],
    {
      identifier: "SupplierProductCells",
      title: "Supplier's terms",
      description: "What a supplier sells something on, which fits together",
      expected: "columns that fit together",
    },
  ),
);

/** What a row says that they charge, for any quantity. */
const pricesOf = (row: Cells): ReadonlyArray<SupplierProduct.SupplierPrice> =>
  Array.map(
    Option.toArray(
      Option.zipWith(
        Option.fromUndefinedOr(row.price),
        Option.fromUndefinedOr(row.currency),
        Money.make,
      ),
    ),
    (price) => ({ price, validity: validityOf(row) }),
  );

/** The prices with these in place of those for any quantity in their currency. */
const repriced = (
  stored: ReadonlyArray<SupplierProduct.SupplierPrice>,
  prices: ReadonlyArray<SupplierProduct.SupplierPrice>,
) => [
  ...Array.filter(
    stored,
    ({ price, minimumQuantity = Decimal.zero }) =>
      !BigDecimal.isZero(minimumQuantity) ||
      !Array.some(prices, (each) => each.price.currency === price.currency),
  ),
  ...prices,
];

/**
 * What the tenant's suppliers sell: each row is the terms of a `supplier`, a
 * party that `../party/PartyImporter` brought in, for a `variant`, which
 * `ProductImporter.variants` did, in a `unit`.
 *
 * - `unit` is the one that the product is usually bought in, by default, and
 *   `contents` how many of its base unit that holds, where the product doesn't
 *   say.
 * - `supplierSku` and `description` are what they call it.
 * - `price` is what one of the unit costs, in a `currency`, from `validFrom`
 *   until `validUntil`.
 * - `minimumQuantity` and `multiple` are what they sell, and `leadTimeDays` how
 *   long it takes.
 * - `isPreferred` is `yes` for the one to turn to first, and `priority` the
 *   order of the rest, the lowest first.
 *
 * A new price takes the place of the one in its currency, and leaves those for
 * larger quantities. It takes `supplier-product:create`,
 * `supplier-product:read` and `supplier-product:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SupplierProductImporter from "@thomasfosterau/effect-biz/catalogue/SupplierProductImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties` and `ProductImporter.variants`.
 * console.log(Effect.isEffect(SupplierProductImporter.supplierProducts)); // true
 * ```
 */
export const supplierProducts: Effect.Effect<
  Importer.Importer,
  never,
  SupplierProducts.SupplierProducts
> = Importer.make({
  name: NAME,
  entity: SupplierProduct.ENTITY,
  id: SupplierProduct.SupplierProductId,
  scope: "tenant",
  row: Row,
  key: ["supplier", "variant", "unit"],
  references: Schema.Struct({
    supplier: Importer.requiredReference(PartyImporter.NAME, Party.PartyId),
    variant: Importer.requiredReference(ProductImporter.VARIANTS, Product.VariantId),
  }),
  create: (row, { supplier: supplierId, variant: variantId }) =>
    SupplierProducts.SupplierProducts.use((service) =>
      service.create({
        supplierId,
        variantId,
        prices: pricesOf(row),
        ...Struct.pick(row, [
          "supplierSku",
          "description",
          "unit",
          "contents",
          "minimumQuantity",
          "multiple",
          "leadTimeDays",
          "isPreferred",
          "priority",
        ]),
      }),
    ).pipe(Effect.map(({ id }) => id)),
  update: Effect.fnUntraced(function* (id, row, _, { has }) {
    const service = yield* SupplierProducts.SupplierProducts;
    const { prices } = yield* service.get(id);
    const optional = over(row, has);
    yield* service.update(id, {
      ...optional("supplierSku"),
      ...optional("description"),
      ...optional("contents"),
      ...optional("minimumQuantity"),
      ...optional("multiple"),
      ...optional("leadTimeDays"),
      prices: repriced(prices, pricesOf(row)),
      ...Struct.pick(row, ["isPreferred", "priority"]),
    });
  }),
});
