/**
 * The forecast: how much of a variant a warehouse is thought to sell in a
 * period, so that planning gets it before anybody asks for it.
 *
 * See {@link Forecast} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import * as Location from "../inventory/Location.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as BillOfMaterials from "./BillOfMaterials.js";

/** The kind of entity a forecast is: what errors, events and policies name. */
export const ENTITY = "Forecast";

/** The id of a forecast. */
export const ForecastId = Id.make("ForecastId");

/** The id of a forecast. */
export type ForecastId = typeof ForecastId.Type;

/**
 * How much of a variant is thought to be sold from a warehouse in a period.
 *
 * What is ordered for a day of the period counts against it, so that nothing
 * is got twice. Forecasts whose periods overlap add up, and an order counts
 * against one of them alone: the one that ends first.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Forecast from "@thomasfosterau/effect-biz/manufacturing/Forecast";
 *
 * const july = {
 *   from: CalendarDate.CalendarDate.make("2026-07-01"),
 *   until: CalendarDate.CalendarDate.make("2026-07-31"),
 * };
 * console.log(Forecast.isIn(july, CalendarDate.CalendarDate.make("2026-07-31"))); // true
 * ```
 */
export class Forecast extends Schema.Class<Forecast, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/Forecast/Forecast",
)({
  /** Its id. */
  id: ForecastId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** The warehouse it is sold from. */
  warehouseId: Location.WarehouseId,
  /** What is sold. */
  variantId: Product.VariantId,
  /** The variant's product. */
  productId: Product.ProductId,
  /** The first day of the period. */
  from: CalendarDate.CalendarDate,
  /** The last day of the period. */
  until: CalendarDate.CalendarDate,
  /** How much is sold in all of it, in the product's own unit. */
  quantity: BillOfMaterials.PositiveQuantity,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

const { fields } = Forecast;

/** What a new forecast is made of. */
export const CreateInput = Schema.Struct({
  /** The warehouse it is sold from, which is the current company's. */
  warehouseId: fields.warehouseId,
  /** What is sold, which is kept in stock. */
  variantId: fields.variantId,
  /** The first day of the period. */
  from: fields.from,
  /** The last day of the period. */
  until: fields.until,
  /** How much is sold in all of it, in any unit of the product's. */
  quantity: fields.quantity,
});

/** What a new forecast is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a forecast. */
export const UpdateInput = Schema.Struct({
  /** The first day of the period. */
  from: Schema.optionalKey(fields.from),
  /** The last day of the period. */
  until: Schema.optionalKey(fields.until),
  /** How much is sold in all of it. */
  quantity: Schema.optionalKey(fields.quantity),
});

/** What to change of a forecast. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which forecasts to find: those that meet every condition given. */
export type ForecastQuery = Query.Query<Forecast>;

/** Whether a day is in the period of a forecast. */
export const isIn = (
  { from, until }: Pick<Forecast, "from" | "until">,
  day: CalendarDate.CalendarDate,
): boolean => from <= day && day <= until;
