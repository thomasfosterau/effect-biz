/**
 * Brings in from a file what a company has in stock on the day that it begins
 * to keep its stock here.
 *
 * See {@link openingStock} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as ProductImporter from "../catalogue/ProductImporter.js";
import type * as Products from "../catalogue/Products.js";
import * as Company from "../Company.js";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as Stock from "./Stock.js";
import * as StockEvent from "./StockEvent.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as WarehouseImporter from "./WarehouseImporter.js";

/** What {@link openingStock} is known by. */
export const NAME = "inventory.opening-stock";

const Cells = Schema.Struct({
  variant: Schema.NonEmptyString,
  warehouse: Schema.NonEmptyString,
  location: Schema.optionalKey(Schema.NonEmptyString),
  lot: Schema.optionalKey(Lot.Named.fields.code),
  manufacturedOn: Lot.Named.fields.manufacturedOn,
  expiresOn: Lot.Named.fields.expiresOn,
  quantity: StockRecord.PositiveAmount,
  unit: Schema.optionalKey(Quantity.UnitCode),
  unitCost: Schema.optionalKey(StockRecord.Amount),
  value: Schema.optionalKey(StockRecord.Amount),
  on: CalendarDate.CalendarDate,
  receivedOn: Schema.optionalKey(CalendarDate.CalendarDate),
});

type Cells = typeof Cells.Type;

const Row = Cells.check(
  Schema.makeFilter(
    ({ unitCost, value, lot, manufacturedOn, expiresOn }) => [
      ...((unitCost === undefined) === (value === undefined)
        ? [{ path: ["value"], issue: "Say what it is worth, or what one cost, and not both" }]
        : []),
      ...(lot === undefined && (manufacturedOn ?? expiresOn) !== undefined
        ? [{ path: ["lot"], issue: "Say which lot the dates are of" }]
        : []),
    ],
    {
      identifier: "OpeningStockCells",
      title: "Opening stock",
      description: "Some of a variant, whose columns fit together",
      expected: "columns that fit together",
    },
  ),
);

/** The lot that a row names. */
const lotOf = (row: Cells) =>
  Option.map(Option.fromUndefinedOr(row.lot), (code) => ({
    code,
    ...Struct.pick(row, ["manufacturedOn", "expiresOn"]),
  }));

/** Names what the service refuses by the columns. */
const named = Importer.atColumns({
  ...Record.fromEntries(
    Array.map(["quantity", "lot", "expiresOn", "unitCost", "value", "receivedOn"], (field) => [
      field,
      field,
    ]),
  ),
  variantId: "variant",
  warehouseId: "warehouse",
  locationId: "location",
});

/**
 * What the current company has in stock: each row is how much of a `variant`,
 * which `ProductImporter.variants` brought in, is in a `warehouse` that
 * `WarehouseImporter.warehouses` did.
 *
 * - `on` is the day of the move, and the same in every row: what the stock is
 *   posted at, in the ledger too.
 * - `location` is the `id` of one that `WarehouseImporter.locations` brought
 *   in: where the warehouse keeps its stock unless it says otherwise.
 * - `lot` is the lot or the serial number, needed where the product has them,
 *   with the days that it was made, `manufacturedOn`, and is good until,
 *   `expiresOn`.
 * - `quantity` is in a `unit`, which is the one that the product is counted in
 *   unless it says otherwise.
 * - `value` is what all of it is worth, or `unitCost` what one of the unit
 *   cost, in the company's base currency.
 * - `receivedOn` is when it came in, for stock that leaves in the order it
 *   came: give what is left of each receipt a row, and the cost layers are as
 *   they were.
 *
 * Stock is worth what the file says, whatever the company's method: see
 * `Stock.open`. A row is brought in once, and never changed by a later file:
 * take its posting back with `Stock.reverse`, or put it right with an
 * adjustment. It takes `stock:open`, and `product:list` where a row has no
 * unit.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as OpeningStockImporter from "@thomasfosterau/effect-biz/inventory/OpeningStockImporter";
 *
 * // Give it to `Importer.layer`, beside `WarehouseImporter`'s and `ProductImporter.variants`.
 * console.log(Effect.isEffect(OpeningStockImporter.openingStock)); // true
 * ```
 */
export const openingStock: Effect.Effect<
  Importer.Importer,
  never,
  Stock.Stock | Products.Products | Company.CompanyRepository
> = Importer.make({
  name: NAME,
  entity: StockEvent.AGGREGATE,
  id: StockMove.PostingId,
  scope: "company",
  row: Row,
  key: ["variant", "warehouse", "location", "lot", "receivedOn"],
  references: Schema.Struct({
    variant: Importer.requiredReference(ProductImporter.VARIANTS, Product.VariantId),
    warehouse: Importer.requiredReference(WarehouseImporter.NAME, Location.WarehouseId),
    location: Importer.reference(WarehouseImporter.LOCATIONS, Location.LocationId),
  }),
  create: Effect.fnUntraced(function* (
    row,
    { variant: variantId, warehouse: warehouseId, location: locationId },
  ) {
    const companyId = yield* Tenancy.currentCompany;
    const { baseCurrency } = yield* Company.get(companyId);
    const unit = yield* ProductImporter.unitOf(variantId, row.unit);
    const worth = (amount: Option.Option<Decimal.Decimal>) =>
      Option.map(amount, (each) => Money.make(each, baseCurrency));
    const { id } = yield* Stock.Stock.use((service) =>
      service.open({
        companyId,
        on: row.on,
        lines: [
          {
            variantId,
            warehouseId,
            quantity: new Quantity.Quantity({ amount: row.quantity, unit }),
            ...Record.getSomes({ locationId }),
            ...Record.getSomes({ lot: lotOf(row) }),
            ...Record.getSomes({
              unitCost: worth(Option.fromUndefinedOr(row.unitCost)),
              value: worth(Option.fromUndefinedOr(row.value)),
            }),
            ...Struct.pick(row, ["receivedOn"]),
          },
        ],
      }),
    ).pipe(named);

    return id;
  }),
});
