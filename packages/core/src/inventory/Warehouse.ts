/**
 * A warehouse: a place where a company keeps stock, with the locations goods
 * arrive at, are kept in and leave from.
 *
 * See {@link Warehouse} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Address from "../Address.js";
import * as Audit from "../Audit.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";

/** The entity kind of a warehouse in events, errors and policies. */
export const ENTITY = "Warehouse";

/** A warehouse's id. */
export const WarehouseId = Location.WarehouseId;

/** A warehouse's id. */
export type WarehouseId = Location.WarehouseId;

/** The short name of a warehouse on labels and lists, unique in its company. */
export const Code = Location.Code;

/** An IANA time zone. */
const TimeZone = Schema.String.check(Schema.isNonEmpty());

const Name = Schema.Trimmed.check(Schema.isNonEmpty());

/** Where goods go in a warehouse unless something says otherwise, each a location at its root. */
export const Defaults = Schema.Struct({
  /** Where stock is kept, for a warehouse without bins. */
  stock: Location.LocationId,
  /** Where goods arrive. */
  receiving: Location.LocationId,
  /** Where goods leave from. */
  shipping: Location.LocationId,
  /** Where goods wait to be inspected. */
  quality: Location.LocationId,
  /** Where goods wait to be thrown away. */
  scrap: Location.LocationId,
  /** What is on its way here from another warehouse. */
  transit: Location.LocationId,
});

/** Where goods go in a warehouse unless something says otherwise. */
export type Defaults = typeof Defaults.Type;

/**
 * A warehouse of a company.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
 *
 * console.log(Schema.is(Warehouse.Code)("SYD-1")); // true
 * ```
 */
export class Warehouse extends Schema.Class<Warehouse, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Warehouse/Warehouse",
)({
  /** Its id. */
  id: WarehouseId,
  /** The company whose stock it holds. */
  companyId: Tenancy.CompanyId,
  /** Its short name. */
  code: Code,
  /** What it is called. */
  name: Name,
  /** Where it is. */
  address: Schema.OptionFromNullOr(Address.Address),
  /** Its IANA time zone. */
  timeZone: TimeZone,
  /** Where goods go unless something says otherwise. */
  defaults: Defaults,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a new warehouse is made of. */
export const CreateInput = Schema.Struct({
  /** Its short name. */
  code: Code,
  /** What it is called. */
  name: Name,
  /** Where it is. */
  address: Schema.optionalKey(Address.Address),
  /** Its IANA time zone: the company's unless given. */
  timeZone: Schema.optionalKey(TimeZone),
});

/** What a new warehouse is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a warehouse; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Its short name. */
  code: Schema.optionalKey(Code),
  /** What it is called. */
  name: Schema.optionalKey(Name),
  /** Where it is. */
  address: Schema.optionalKey(Schema.OptionFromNullOr(Address.Address)),
  /** Its IANA time zone. */
  timeZone: Schema.optionalKey(TimeZone),
  /** Where goods go unless something says otherwise; each a location of this warehouse. */
  defaults: Schema.optionalKey(
    Schema.Struct({
      stock: Schema.optionalKey(Location.LocationId),
      receiving: Schema.optionalKey(Location.LocationId),
      shipping: Schema.optionalKey(Location.LocationId),
      quality: Schema.optionalKey(Location.LocationId),
      scrap: Schema.optionalKey(Location.LocationId),
    }),
  ),
});

/** What to change of a warehouse. */
export type UpdateInput = typeof UpdateInput.Type;
