/**
 * A location: a part of a warehouse that stock can be in. Locations are a
 * tree, so a zone has aisles and an aisle has bins.
 *
 * See {@link Location} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The entity kind of a location in events, errors and policies. */
export const ENTITY = "StockLocation";

/** A location's id. */
export const LocationId = Id.make("StockLocationId");

/** A location's id. */
export type LocationId = typeof LocationId.Type;

/** A warehouse's id. */
export const WarehouseId = Id.make("WarehouseId");

/** A warehouse's id. */
export type WarehouseId = typeof WarehouseId.Type;

/** A short name for labels and lists: `A-03-2`. */
export const Code = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9]+([-_./][A-Za-z0-9]+)*$/),
  Schema.isMaxLength(50),
).annotate({
  identifier: "StockCode",
  title: "Code",
  description: "A short name of letters and digits, with -, _, . or / between them",
  examples: ["SYD-1", "A-03-2"],
});

/** A short name for labels and lists. */
export type Code = typeof Code.Type;

/**
 * What a location is for. Stock in an `internal` one may be promised and
 * picked. What has arrived, waits for inspection, is packed, is to be thrown
 * away or is on its way is held, but is not available.
 */
export const Kind = Schema.Literals([
  "internal",
  "receiving",
  "shipping",
  "quality",
  "scrap",
  "transit",
]);

/** What a location is for. */
export type Kind = typeof Kind.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty());

/** What a location is meant to hold, as a hint: nothing refuses more. */
export const Capacity = Schema.Struct({
  /** The most weight. */
  weight: Schema.optionalKey(Quantity.NonNegativeQuantity),
  /** The most volume. */
  volume: Schema.optionalKey(Quantity.NonNegativeQuantity),
});

/** What a location is meant to hold. */
export type Capacity = typeof Capacity.Type;

/**
 * A location of a warehouse.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
 *
 * console.log(Schema.is(Location.Kind)("quality")); // true
 * ```
 */
export class Location extends Schema.Class<Location, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/Location/Location",
)({
  /** Its id. */
  id: LocationId,
  /** The company whose stock it holds. */
  companyId: Tenancy.CompanyId,
  /** The warehouse it is in. */
  warehouseId: WarehouseId,
  /** The location it is within. */
  parentId: Schema.OptionFromNullOr(LocationId),
  /** Its short name, unique in its warehouse. */
  code: Code,
  /** What it is called. */
  name: Schema.OptionFromNullOr(Name),
  /** What it is for. */
  kind: Kind,
  /** Whether orders are picked from it. */
  isPickable: Schema.Boolean,
  /** Whether stock is put in it: not in a zone or an aisle that only has bins. */
  isStorable: Schema.Boolean,
  /** What it is meant to hold. */
  capacity: Schema.OptionFromNullOr(Capacity),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a new location is made of. */
export const CreateInput = Schema.Struct({
  /** The warehouse it is in. */
  warehouseId: WarehouseId,
  /** The location it is within; at the root unless given. */
  parentId: Schema.optionalKey(LocationId),
  /** Its short name. */
  code: Code,
  /** What it is called. */
  name: Schema.optionalKey(Name),
  /** What it is for: `internal` unless given. */
  kind: Schema.optionalKey(Kind),
  /** Whether orders are picked from it: yes unless given. */
  isPickable: Schema.optionalKey(Schema.Boolean),
  /** Whether stock is put in it: yes unless given. */
  isStorable: Schema.optionalKey(Schema.Boolean),
  /** What it is meant to hold. */
  capacity: Schema.optionalKey(Capacity),
});

/** What a new location is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a location; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** Its short name. */
  code: Schema.optionalKey(Code),
  /** What it is called. */
  name: Schema.optionalKey(Schema.OptionFromNullOr(Name)),
  /** Whether orders are picked from it. */
  isPickable: Schema.optionalKey(Schema.Boolean),
  /** Whether stock is put in it. */
  isStorable: Schema.optionalKey(Schema.Boolean),
  /** What it is meant to hold. */
  capacity: Schema.optionalKey(Schema.OptionFromNullOr(Capacity)),
});

/** What to change of a location. */
export type UpdateInput = typeof UpdateInput.Type;

/** The locations of a warehouse, by id. */
export type Tree = HashMap.HashMap<LocationId, Pick<Location, "id" | "parentId">>;

/** Locations by their ids. */
export const treeOf = (locations: ReadonlyArray<Pick<Location, "id" | "parentId">>): Tree =>
  HashMap.fromIterable(Array.map(locations, (each) => [each.id, each] as const));

/**
 * A location and those it is within, nearest first. It ends where one is
 * missing or comes round again.
 */
export const pathOf = (tree: Tree, id: LocationId): ReadonlyArray<LocationId> => {
  const from = (at: LocationId, seen: ReadonlyArray<LocationId>): ReadonlyArray<LocationId> =>
    Array.contains(seen, at)
      ? seen
      : Option.match(HashMap.get(tree, at), {
          onNone: () => seen,
          onSome: ({ parentId }) =>
            Option.match(parentId, {
              onNone: () => [...seen, at],
              onSome: (parent) => from(parent, [...seen, at]),
            }),
        });
  return from(id, []);
};

/** A location and everything within it. */
export const within = (tree: Tree, id: LocationId): ReadonlyArray<LocationId> =>
  Array.filter(Array.fromIterable(HashMap.keys(tree)), (each) =>
    Array.contains(pathOf(tree, each), id),
  );

/** Which locations to find: those that meet every condition given. */
export interface LocationQuery extends Query.Query<Location> {
  /** They are directly within one of these. */
  readonly parentIds?: ReadonlyArray<string>;
}
