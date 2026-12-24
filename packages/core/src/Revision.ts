/**
 * What tells one state of an entity from the next, when a provider can
 * compare them.
 *
 * It means nothing to anyone but the provider that gave it: a row's version
 * to one, an ETag to another. A caller sends back the one it read, and the
 * command is refused when the entity has changed since. An entity from a
 * provider that cannot compare has none, and a command that is sent one there
 * is refused too (`BizError.Unsupported`), so that nobody relies on it.
 *
 * See {@link Revision} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";

/**
 * A state of an entity, as its provider names it.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Revision from "@thomasfosterau/effect-biz/Revision";
 *
 * console.log(Schema.is(Revision.Revision)("")); // false
 * ```
 */
export const Revision = Schema.NonEmptyString.pipe(Schema.brand("Revision")).annotate({
  identifier: "Revision",
  title: "Revision",
  description: "The state of an entity, as it was read: send it back as it is",
});

/** A state of an entity, as its provider names it. */
export type Revision = typeof Revision.Type;
