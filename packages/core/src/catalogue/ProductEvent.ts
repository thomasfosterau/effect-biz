/**
 * The events recorded of products, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as Product from "./Product.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  productId: Product.ProductId,
  variantIds: Schema.Array(Product.VariantId),
});

/**
 * A product was created.
 *
 * @example
 * ```ts
 * import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
 *
 * console.log(ProductEvent.Created.type); // "catalogue.product.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.product.created", Named);

/** A product changed. */
export const Updated = DomainEvent.make("catalogue.product.updated", Named);

/** A product became active: it may be sold and bought. */
export const Activated = DomainEvent.make("catalogue.product.activated", Named);

/** A product was discontinued: nothing new is sold or bought of it. */
export const Discontinued = DomainEvent.make("catalogue.product.discontinued", Named);

/** A product was archived. */
export const Archived = DomainEvent.make("catalogue.product.archived", Named);

/** A product was restored. */
export const Restored = DomainEvent.make("catalogue.product.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Activated,
  Discontinued,
  Archived,
  Restored,
]);
