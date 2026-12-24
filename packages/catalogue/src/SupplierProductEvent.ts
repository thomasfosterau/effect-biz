/**
 * The events recorded of suppliers' terms, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Schema from "effect/Schema";
import * as Product from "./Product.js";
import * as SupplierProduct from "./SupplierProduct.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  supplierProductId: SupplierProduct.SupplierProductId,
  supplierId: Party.PartyId,
  variantId: Product.VariantId,
});

/**
 * A supplier's terms for a product were created.
 *
 * @example
 * ```ts
 * import * as SupplierProductEvent from "@thomasfosterau/effect-biz-catalogue/SupplierProductEvent";
 *
 * console.log(SupplierProductEvent.Created.type); // "catalogue.supplier-product.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.supplier-product.created", Named);

/** A supplier's terms for a product changed. */
export const Updated = DomainEvent.make("catalogue.supplier-product.updated", Named);

/** A supplier's terms for a product were archived. */
export const Archived = DomainEvent.make("catalogue.supplier-product.archived", Named);

/** A supplier's terms for a product were restored. */
export const Restored = DomainEvent.make("catalogue.supplier-product.restored", Named);
