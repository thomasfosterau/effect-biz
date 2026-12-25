/**
 * How much of a variant a location has, by lot: the sum of the ledger's
 * moves, kept up to date with them in the same transaction.
 *
 * See {@link availableOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockRecord from "./StockRecord.js";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The entity kind of a stock level in events, errors and policies. */
export const ENTITY = "StockLevel";

/** A stock level's id. */
export const LevelId = Id.make("StockLevelId");

/** A stock level's id. */
export type LevelId = typeof LevelId.Type;

/** What there is of one variant, and of one lot of it, in one location. */
export class StockLevel extends Schema.Class<StockLevel, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/StockLevel/StockLevel",
)({
  /** Its id. */
  id: LevelId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** The location in it. */
  locationId: Location.LocationId,
  /** What it is of. */
  variantId: Product.VariantId,
  /** The lot or serial number of it. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** The product's base unit, which every amount is in. */
  unit: Quantity.UnitCode,
  /** How much is there. Less than nothing only where the company allows it. */
  onHand: Decimal.Decimal,
  /** How much of it is set aside. */
  reserved: StockRecord.Amount,
  /** Whether there is none, and none is set aside. */
  isEmpty: Schema.Boolean,
  /** When it was last counted. */
  countedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What tells one level of a company from another: where, what, and which lot. */
export const keyOf = ({
  companyId,
  locationId,
  variantId,
  lotId,
}: Pick<StockLevel, "companyId" | "locationId" | "variantId" | "lotId">): string =>
  [companyId, locationId, variantId, Option.getOrElse(lotId, () => "")].join("/");

/**
 * How much of a level is not set aside.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
 *
 * const level = { onHand: Decimal.make("10"), reserved: Decimal.make("4") };
 * console.log(BigDecimal.format(StockLevel.availableOf(level))); // "6"
 * ```
 */
export const availableOf = ({
  onHand,
  reserved,
}: Pick<StockLevel, "onHand" | "reserved">): BigDecimal.BigDecimal =>
  BigDecimal.subtract(onHand, reserved);

/** What a warehouse has of a variant, all its locations together, in the product's base unit. */
export const Availability = Schema.Struct({
  /** What it is of. */
  variantId: Product.VariantId,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** How much is there, wherever in the warehouse. */
  onHand: Decimal.Decimal,
  /** How much of that is set aside. */
  reserved: Decimal.Decimal,
  /** How much may be promised: in locations that are picked from, and not set aside. */
  available: Decimal.Decimal,
  /** How much is on its way. */
  incoming: Decimal.Decimal,
  /** How much is promised and has not left, whether or not it is set aside. */
  outgoing: Decimal.Decimal,
  /** What is left when all of that has come and gone: `onHand` + `incoming` − `outgoing`. */
  projected: Decimal.Decimal,
});

/** What a warehouse has of a variant. */
export type Availability = typeof Availability.Type;

/** Which availability is wanted. */
export const AvailabilityInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** Of what. */
  variantIds: Schema.Array(Product.VariantId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(StockRecord.maxLines),
  ),
  /** In which warehouses: all of the company's unless given. */
  warehouseIds: Schema.optionalKey(Schema.Array(Location.WarehouseId)),
  /** Counts only what arrives by this day as incoming. */
  by: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Which availability is wanted. */
export type AvailabilityInput = typeof AvailabilityInput.Type;

/** What there was of a variant in a location at a moment, by the ledger. */
export const Held = Schema.Struct({
  /** What it is of. */
  variantId: Product.VariantId,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** The location in it. */
  locationId: Location.LocationId,
  /** The lot or serial number of it. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** How much, in the product's base unit. */
  onHand: Decimal.Decimal,
});

/** What there was of a variant in a location at a moment. */
export type Held = typeof Held.Type;

/** What to add the ledger up for. */
export const AsOfInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** Of what. */
  variantIds: Schema.Array(Product.VariantId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(StockRecord.maxLines),
  ),
  /** The moment: now unless given. */
  at: Schema.optionalKey(Schema.DateTimeUtcFromString),
});

/** What to add the ledger up for. */
export type AsOfInput = typeof AsOfInput.Type;

/** Which stock levels to find: those that meet every condition given. */
export interface StockLevelQuery extends Query.Query<StockLevel> {
  /** They are of one of these lots. */
  readonly lotIds?: ReadonlyArray<string>;
}
