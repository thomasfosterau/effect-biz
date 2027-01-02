/**
 * Brings a company's positions in from a file, with what each reports to.
 *
 * See {@link positions} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Importer from "../imports/Importer.js";
import * as Department from "./Department.js";
import * as DepartmentImporter from "./DepartmentImporter.js";
import * as Position from "./Position.js";
import * as Positions from "./Positions.js";

/** What {@link positions} is known by. */
export const NAME = "hr.positions";

/**
 * The positions of the current company, each under the `code` that the source
 * knows it by, which is not kept in the position: its `title` and, where it
 * has them, its `department`'s code, the code of the position that it
 * `reportsTo`, and its `budget` of full-time people.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
 * import * as PositionImporter from "@thomasfosterau/effect-biz/hr/PositionImporter";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 *
 * // It names departments, so a host that has it has their importer too.
 * const importers = Importer.layer(
 *   Effect.all([DepartmentImporter.departments, PositionImporter.positions]),
 * );
 *
 * console.log(Layer.isLayer(importers)); // true
 * ```
 */
export const positions: Effect.Effect<Importer.Importer, never, Positions.Positions> =
  Importer.make({
    name: NAME,
    entity: Position.ENTITY,
    id: Position.PositionId,
    scope: "company",
    row: Schema.Struct({
      code: Schema.NonEmptyString,
      title: Position.Position.fields.title,
      department: Schema.optionalKey(Schema.NonEmptyString),
      reportsTo: Schema.optionalKey(Schema.NonEmptyString),
      budget: Schema.optionalKey(Position.FullTimeEquivalent),
    }),
    key: ["code"],
    references: Schema.Struct({
      department: Importer.reference(DepartmentImporter.NAME, Department.DepartmentId),
      reportsTo: Importer.reference(NAME, Position.PositionId),
    }),
    create: ({ title, budget }, { department, reportsTo }) =>
      Positions.Positions.use((service) =>
        service.create({
          title,
          ...(budget !== undefined && { budget }),
          ...Record.getSomes({ departmentId: department }),
          ...Record.getSomes({ reportsToId: reportsTo }),
        }),
      ).pipe(Effect.map(({ id }) => id)),
    update: (id, { title, budget }, { department, reportsTo }, columns) =>
      Positions.Positions.use((service) =>
        service.update(id, {
          title,
          ...(budget !== undefined && { budget }),
          ...(columns.has("department") && { departmentId: department }),
          ...(columns.has("reportsTo") && { reportsToId: reportsTo }),
        }),
      ),
  });
