/**
 * Brings a business's own units of measure in from a file.
 *
 * See {@link units} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import { countTo } from "./internal/importing.js";
import * as Unit from "./Unit.js";
import * as Units from "./Units.js";

/** What {@link units} is known by. */
export const NAME = "catalogue.units";

const { fields } = Unit.Definition;

/**
 * The units of measure that the standard ones don't have, each under its
 * `code`, with its `name` and its `category`: `count`, `mass`, `length`,
 * `area`, `volume`, `time` or `package`.
 *
 * - `factor` is how many of the category's first unit one of it is, such as of
 *   a kilogram: 1 by default, as it says nothing of a package.
 * - `decimals` is how many a quantity of it may have: none by default.
 *
 * What a unit is worth never changes, so a later file renames it or changes its
 * decimals alone. It takes `unit:create` and `unit:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as UnitImporter from "@thomasfosterau/effect-biz/catalogue/UnitImporter";
 *
 * console.log(Effect.isEffect(UnitImporter.units)); // true: give it to `Importer.layer`
 * ```
 */
export const units: Effect.Effect<Importer.Importer, never, Units.Units> = Importer.make({
  name: NAME,
  entity: Unit.ENTITY,
  id: Unit.UnitId,
  scope: "tenant",
  row: Schema.Struct({
    code: fields.code,
    name: fields.name,
    category: fields.category,
    factor: Schema.optionalKey(fields.factor),
    decimals: Schema.optionalKey(countTo(12)),
  }),
  key: ["code"],
  references: Schema.Struct({}),
  create: ({ factor = Decimal.one, decimals = 0, ...row }) =>
    Units.Units.use((service) => service.create({ ...row, factor, decimals })).pipe(
      Effect.map(({ id }) => id),
    ),
  update: Effect.fnUntraced(function* (id, row) {
    const service = yield* Units.Units;
    yield* service.update(id, Struct.pick(row, ["name", "decimals"]));
  }),
});
