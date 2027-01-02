/**
 * Brings a company's warehouses in from a file, and the locations in them.
 *
 * See {@link warehouses} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Importer from "../imports/Importer.js";
import * as Location from "./Location.js";
import * as Locations from "./Locations.js";
import * as Warehouse from "./Warehouse.js";
import * as Warehouses from "./Warehouses.js";

/** What {@link warehouses} is known by. */
export const NAME = "inventory.warehouses";

/** What {@link locations} is known by. */
export const LOCATIONS = "inventory.locations";

const idsOf = <Id>({ items }: { readonly items: ReadonlyArray<{ readonly id: Id }> }) =>
  Array.map(items, ({ id }) => id);

/**
 * The warehouses of the current company, each under its `code`: its `name`
 * and, where it is not the company's, its `timeZone`. Its address is given to
 * it afterwards, with `Warehouses.update`.
 *
 * One whose code a warehouse has already is a problem until somebody says
 * that it is that one. It takes `warehouse:create`, `warehouse:update` and
 * `warehouse:list`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as WarehouseImporter from "@thomasfosterau/effect-biz/inventory/WarehouseImporter";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 *
 * // Give it `Warehouses` and `Locations`, and give it to the layer of `ImportJobs`.
 * const importers = Importer.layer(
 *   Effect.all([WarehouseImporter.warehouses, WarehouseImporter.locations]),
 * );
 *
 * console.log(Layer.isLayer(importers)); // true
 * ```
 */
export const warehouses: Effect.Effect<Importer.Importer, never, Warehouses.Warehouses> =
  Importer.make({
    name: NAME,
    entity: Warehouse.ENTITY,
    id: Warehouse.WarehouseId,
    scope: "company",
    row: Schema.Struct(Struct.pick(Warehouse.CreateInput.fields, ["code", "name", "timeZone"])),
    key: ["code"],
    unique: ["code"],
    references: Schema.Struct({}),
    create: (row) =>
      Effect.map(
        Warehouses.Warehouses.use((service) => service.create(row)),
        ({ id }) => id,
      ),
    match: ({ code }) =>
      Effect.map(
        Warehouses.Warehouses.use((service) => service.find({ eq: { code } })),
        idsOf,
      ),
    update: (id, row) =>
      Warehouses.Warehouses.use((service) =>
        service.update(id, Struct.pick(row, ["name", "timeZone"])),
      ),
  });

const { fields } = Location.CreateInput;

/**
 * The locations in them: each row is one `warehouse`'s, under its `id` where
 * it comes from and the `code` on its label, which two warehouses may both
 * have.
 *
 * - `parent` is the `id` of the location that it is within, which may come
 *   later in the file.
 * - `kind` is what it is for: `internal` unless it says otherwise.
 * - `isPickable` is `no` where orders are not picked from it, and `isStorable`
 *   where nothing is put in it, as in an aisle that only has bins.
 *
 * One that was brought in before is changed in all but where it is, and what
 * it is for. One whose code the warehouse has already is a problem until
 * somebody says that it is that one. It takes `stock-location:create`,
 * `stock-location:update` and `stock-location:list`.
 *
 * @example
 * ```ts
 * import * as WarehouseImporter from "@thomasfosterau/effect-biz/inventory/WarehouseImporter";
 *
 * console.log(WarehouseImporter.LOCATIONS); // "inventory.locations"
 * ```
 */
export const locations: Effect.Effect<Importer.Importer, never, Locations.Locations> =
  Importer.make({
    name: LOCATIONS,
    entity: Location.ENTITY,
    id: Location.LocationId,
    scope: "company",
    row: Schema.Struct({
      id: Schema.NonEmptyString,
      warehouse: Schema.NonEmptyString,
      parent: Schema.optionalKey(Schema.NonEmptyString),
      code: fields.code,
      name: fields.name,
      kind: fields.kind,
      isPickable: Schema.optionalKey(Importer.YesOrNo),
      isStorable: Schema.optionalKey(Importer.YesOrNo),
    }),
    key: ["id"],
    references: Schema.Struct({
      warehouse: Importer.requiredReference(NAME, Location.WarehouseId),
      parent: Importer.reference(LOCATIONS, Location.LocationId),
    }),
    create: (row, { warehouse: warehouseId, parent: parentId }) =>
      Effect.map(
        Locations.Locations.use((service) =>
          service.create({
            warehouseId,
            ...Record.getSomes({ parentId }),
            ...Struct.pick(row, ["code", "name", "kind", "isPickable", "isStorable"]),
          }),
        ),
        ({ id }) => id,
      ),
    match: ({ code }, { warehouse: warehouseId }) =>
      Effect.map(
        Locations.Locations.use((service) => service.find({ eq: { warehouseId, code } })),
        idsOf,
      ),
    update: (id, row, _, { has }) =>
      Locations.Locations.use((service) =>
        service.update(id, {
          ...Struct.pick(row, ["code", "isPickable", "isStorable"]),
          ...(has("name") && { name: Option.fromUndefinedOr(row.name) }),
        }),
      ),
  });
