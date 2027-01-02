/**
 * A store: a place where a company sells at the counter. It sells the stock
 * of one location of a warehouse, at the prices of one price list, and its
 * tills are registers (`./Register`).
 *
 * See {@link Code} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as PriceList from "../catalogue/PriceList.js";
import * as Currency from "../Currency.js";
import * as Id from "../Id.js";
import * as Location from "../inventory/Location.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a store is: what errors, events and policies name. */
export const ENTITY = "Store";

/** A store's id. */
export const StoreId = Id.make("StoreId");

/** A store's id. */
export type StoreId = typeof StoreId.Type;

/**
 * A short name for receipts and lists, in capitals, so that no two differ
 * only by case.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Store from "@thomasfosterau/effect-biz/pos/Store";
 *
 * const isCode = Schema.is(Store.Code);
 * console.log(isCode("SYD-1"), isCode("syd-1")); // true false
 * ```
 */
export const Code = Schema.String.check(
  Schema.isPattern(/^[A-Z0-9]+(-[A-Z0-9]+)*$/),
  Schema.isMaxLength(20),
).annotate({
  identifier: "PosCode",
  title: "Code",
  description: "A short name of capital letters and digits, with - between them",
  examples: ["SYD", "FRONT-1"],
});

/** A short name for receipts and lists. */
export type Code = typeof Code.Type;

/** What people call a store or a register. */
export const Name = Schema.Trimmed.check(Schema.isNonEmpty());

/** What people call a store or a register. */
export type Name = typeof Name.Type;

/** A place where a company sells at the counter. */
export class Store extends Schema.Class<Store, { readonly brand: unique symbol }>(
  "@effect-biz/pos/Store/Store",
)({
  /** Its id. */
  id: StoreId,
  /** The company that sells there. */
  companyId: Tenancy.CompanyId,
  /** Its short name, unique in its company. */
  code: Code,
  /** What it is called. */
  name: Name,
  /** The warehouse whose stock it sells. */
  warehouseId: Location.WarehouseId,
  /** The location of the warehouse that what is sold is taken from. */
  locationId: Location.LocationId,
  /** The list its prices come from. */
  priceListId: PriceList.PriceListId,
  /** The currency it sells in, which never changes. */
  currency: Currency.CurrencyCode,
  /** Whether the prices it shows include tax, as its price list says. */
  isTaxInclusive: Schema.Boolean,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a new store is made of. Its currency, and whether its prices include tax, are its price list's. */
export const CreateInput = Schema.Struct({
  /** Its short name. */
  code: Code,
  /** What it is called. */
  name: Name,
  /** The warehouse whose stock it sells. */
  warehouseId: Location.WarehouseId,
  /** The location it sells from, which orders are picked from: where the warehouse keeps stock unless given. */
  locationId: Schema.optionalKey(Location.LocationId),
  /** The list its prices come from. */
  priceListId: PriceList.PriceListId,
});

/** What a new store is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a store; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Its short name. */
  code: Schema.optionalKey(Code),
  /** What it is called. */
  name: Schema.optionalKey(Name),
  /** The warehouse whose stock it sells, from where that keeps stock unless a location is given too. */
  warehouseId: Schema.optionalKey(Location.WarehouseId),
  /** The location it sells from. */
  locationId: Schema.optionalKey(Location.LocationId),
  /** The list its prices come from, in the same currency. */
  priceListId: Schema.optionalKey(PriceList.PriceListId),
});

/** What to change of a store. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which stores to find: those that meet every condition given. */
export type StoreQuery = Query.Query<Store>;
