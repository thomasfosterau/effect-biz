/**
 * Brings a company's departments in from a file, with what each is part of.
 *
 * See {@link departments} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Importer from "../imports/Importer.js";
import * as Department from "./Department.js";
import * as Departments from "./Departments.js";

/** What {@link departments} is known by. */
export const NAME = "hr.departments";

/**
 * The departments of the current company, each under its code: `code`, `name`
 * and, where it is part of another, the `parent`'s code. A department may come
 * before its parent in the file. One that was brought in before is changed in
 * all but its code, and stays in its parent where the file has no such column.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 *
 * // Give it `Departments`, and give it to the layer of `ImportJobs`.
 * const importers = Importer.layer(Effect.all([DepartmentImporter.departments]));
 *
 * console.log(Layer.isLayer(importers)); // true
 * ```
 */
export const departments: Effect.Effect<Importer.Importer, never, Departments.Departments> =
  Importer.make({
    name: NAME,
    entity: Department.ENTITY,
    id: Department.DepartmentId,
    scope: "company",
    row: Schema.Struct({
      code: Department.Code,
      name: Department.CreateInput.fields.name,
      parent: Schema.optionalKey(Department.Code),
    }),
    key: ["code"],
    unique: ["code"],
    references: Schema.Struct({ parent: Importer.reference(NAME, Department.DepartmentId) }),
    create: ({ code, name }, { parent }) =>
      Departments.Departments.use((service) =>
        service.create({
          code,
          name,
          ...Option.match(parent, { onNone: () => ({}), onSome: (parentId) => ({ parentId }) }),
        }),
      ).pipe(Effect.map(({ id }) => id)),
    update: (id, { name }, { parent: parentId }, columns) =>
      Departments.Departments.use((service) =>
        service.update(id, { name, ...(columns.has("parent") && { parentId }) }),
      ),
  });
