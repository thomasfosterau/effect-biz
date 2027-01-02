/**
 * Brings in what variants differ in, such as their size, from a file.
 *
 * See {@link attributes} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Importer from "../imports/Importer.js";
import * as Attribute from "./Attribute.js";
import * as Attributes from "./Attributes.js";
import { Values } from "./internal/importing.js";

/** What {@link attributes} is known by. */
export const NAME = "catalogue.attributes";

const Row = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Attribute.CreateInput.fields.name,
  values: Values.check(Schema.isMinLength(1)),
});

/** The values, of which every row has one. */
const some = (values: ReadonlyArray<Attribute.Value>) =>
  Effect.orDie(Effect.fromOption(Option.liftPredicate(values, Array.isReadonlyArrayNonEmpty)));

/**
 * What products' variants differ in, each under an `id`, with its `name` and
 * all its `values`, by their codes: `S=Small; M=Medium`. A code alone is its
 * own name.
 *
 * A later file renames the values and adds to them: one that it leaves out
 * stays. It takes `attribute:create`, `attribute:read` and `attribute:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as AttributeImporter from "@thomasfosterau/effect-biz/catalogue/AttributeImporter";
 *
 * console.log(Effect.isEffect(AttributeImporter.attributes)); // true: give it to `Importer.layer`
 * ```
 */
export const attributes: Effect.Effect<Importer.Importer, never, Attributes.Attributes> =
  Importer.make({
    name: NAME,
    entity: Attribute.ENTITY,
    id: Attribute.AttributeId,
    scope: "tenant",
    row: Row,
    key: ["id"],
    references: Schema.Struct({}),
    create: ({ name, values }) =>
      Effect.flatMap(some(values), (all) =>
        Attributes.Attributes.use((service) => service.create({ name, values: all })),
      ).pipe(Effect.map(({ id }) => id)),
    update: Effect.fnUntraced(function* (id, { name, values }) {
      const service = yield* Attributes.Attributes;
      const stored = yield* service.get(id);
      const kept = Array.map(stored.values, (value) =>
        Option.getOrElse(Attribute.valueOf({ values }, value.code), () => value),
      );
      const added = Array.filter(values, ({ code }) =>
        Option.isNone(Attribute.valueOf(stored, code)),
      );
      yield* service.update(id, { name, values: yield* some([...kept, ...added]) });
    }),
  });
