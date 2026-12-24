/**
 * The events recorded of categories, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Category from "./Category.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  categoryId: Category.CategoryId,
});

/**
 * A category was created.
 *
 * @example
 * ```ts
 * import * as CategoryEvent from "@thomasfosterau/effect-biz/catalogue/CategoryEvent";
 *
 * console.log(CategoryEvent.Created.type); // "catalogue.category.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.category.created", Named);

/** A category changed. */
export const Updated = DomainEvent.make("catalogue.category.updated", Named);

/** A category was archived. */
export const Archived = DomainEvent.make("catalogue.category.archived", Named);

/** A category was restored. */
export const Restored = DomainEvent.make("catalogue.category.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
