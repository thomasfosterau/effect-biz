/**
 * A lot or a serial number: stock that is told apart from the rest of its
 * variant. A serial number is a lot of one, and the record says where that
 * one is.
 *
 * See {@link Lot} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Schema from "effect/Schema";

/** The entity kind of a lot in events, errors and policies. */
export const ENTITY = "StockLot";

/** A lot's id. */
export const LotId = Id.make("StockLotId");

/** A lot's id. */
export type LotId = typeof LotId.Type;

/** What tells it apart: the lot's code, or the serial number. */
export const LotCode = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100));

/** What tells it apart. */
export type LotCode = typeof LotCode.Type;

/** Whether it is a lot of any size, or one thing with a serial number. */
export const Kind = Schema.Literals(["lot", "serial"]);

/** Whether it is a lot or a serial number. */
export type Kind = typeof Kind.Type;

/** Where the one thing with a serial number is. */
export const Whereabouts = Schema.Struct({
  /** In stock, or the way it left. */
  status: Schema.Literals(["in-stock", "returned", "shipped", "removed", "consumed"]),
  /** The warehouse it is in. */
  warehouseId: Schema.OptionFromNullOr(Location.WarehouseId),
  /** The location it is in. */
  locationId: Schema.OptionFromNullOr(Location.LocationId),
});

/** Where the one thing with a serial number is. */
export type Whereabouts = typeof Whereabouts.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

const known = {
  /** When it was made. */
  manufacturedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day it is good. */
  expiresOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What the supplier calls it. */
  supplierReference: Schema.optionalKey(Text),
};

/**
 * A lot or a serial number.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
 *
 * console.log(Schema.is(Lot.Kind)("serial")); // true
 * ```
 */
export class Lot extends Schema.Class<Lot, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Lot/Lot",
)({
  /** Its id. */
  id: LotId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The variant it is of. */
  variantId: Product.VariantId,
  /** Whether it is a lot or a serial number. */
  kind: Kind,
  /** What tells it apart from others of its variant. */
  code: LotCode,
  /** When it was made. */
  manufacturedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last day it is good. */
  expiresOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What the supplier calls it. */
  supplierReference: Schema.OptionFromNullOr(Text),
  /** Where it is, for a serial number that has moved. */
  whereabouts: Schema.OptionFromNullOr(Whereabouts),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** The lot of something that moves: one there is, or a new one. */
export const Named = Schema.Struct({
  /** What tells it apart. */
  code: LotCode,
  ...known,
});

/** The lot of something that moves. */
export type Named = typeof Named.Type;

/** A lot to register before anything of it moves. */
export const RegisterInput = Schema.Struct({
  /** The variant it is of. */
  variantId: Product.VariantId,
  ...Named.fields,
});

/** A lot to register. */
export type RegisterInput = typeof RegisterInput.Type;

/** What to change of a lot; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** When it was made. */
  manufacturedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** The last day it is good. */
  expiresOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** What the supplier calls it. */
  supplierReference: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
});

/** What to change of a lot. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which lots to find: those that meet every condition given. */
export interface LotQuery extends Query.Query<Lot> {
  /** They expire by this day. */
  readonly expiresBy?: string;
}
