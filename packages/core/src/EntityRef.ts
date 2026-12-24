/**
 * A reference to any record of the host's: the kind of entity it is and its
 * id, for what can be attached to a record of any module (a note, a file, an
 * audit trail).
 *
 * See {@link EntityRef} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";

/** The fields of an {@link EntityRef}, for an entity's schema to spread. */
export const fields = {
  /** The kind of entity, as its module names it in events and errors: `"Ticket"`. */
  entityKind: Schema.NonEmptyString,
  /** Its id. */
  entityId: Schema.NonEmptyString,
};

/**
 * A record, by its kind and id. Nothing here checks that it exists.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
 *
 * const ticket: EntityRef.EntityRef = {
 *   entityKind: "Ticket",
 *   entityId: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 * };
 * console.log(Schema.is(EntityRef.EntityRef)(ticket)); // true
 * ```
 */
export const EntityRef = Schema.Struct(fields);

/** A record, by its kind and id. */
export type EntityRef = typeof EntityRef.Type;
