/**
 * Brings the categories of products in from a file.
 *
 * See {@link categories} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Importer from "../imports/Importer.js";
import * as Categories from "./Categories.js";
import * as Category from "./Category.js";

/** What {@link categories} is known by. */
export const NAME = "catalogue.categories";

/**
 * The categories that products are in, each under an `id`, with its `name`
 * and the `parent` that it is within, by that one's `id`. It takes
 * `category:create` and `category:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CategoryImporter from "@thomasfosterau/effect-biz/catalogue/CategoryImporter";
 *
 * console.log(Effect.isEffect(CategoryImporter.categories)); // true: give it to `Importer.layer`
 * ```
 */
export const categories: Effect.Effect<Importer.Importer, never, Categories.Categories> =
  Importer.make({
    name: NAME,
    entity: Category.ENTITY,
    id: Category.CategoryId,
    scope: "tenant",
    row: Schema.Struct({
      id: Schema.NonEmptyString,
      name: Category.CreateInput.fields.name,
      parent: Schema.optionalKey(Schema.NonEmptyString),
    }),
    key: ["id"],
    references: Schema.Struct({ parent: Importer.reference(NAME, Category.CategoryId) }),
    create: ({ name }, { parent }) =>
      Categories.Categories.use((service) =>
        service.create({ name, ...Record.getSomes({ parentId: parent }) }),
      ).pipe(Effect.map(({ id }) => id)),
    update: (id, { name }, { parent: parentId }, columns) =>
      Categories.Categories.use((service) =>
        service.update(id, { name, ...(columns.has("parent") && { parentId }) }),
      ),
  });
