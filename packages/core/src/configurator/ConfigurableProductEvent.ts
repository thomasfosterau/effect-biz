/**
 * The events a configurable product's commands record, each at version 1. A payload
 * carries ids, never a name or other personal data.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as ConfigurableProduct from "./ConfigurableProduct.js";

/** What every event of a configurable product carries. */
export const Payload = Schema.Struct({
  /** The configurable product. */
  configurableProductId: ConfigurableProduct.ConfigurableProductId,
  /** The company that sells and makes it. */
  companyId: ConfigurableProduct.ConfigurableProduct.fields.companyId,
  /** The product. */
  productId: ConfigurableProduct.ConfigurableProduct.fields.productId,
});

/** What every event of a configurable product carries. */
export type Payload = typeof Payload.Type;

/** The payload of a configurable product's events. */
export const payloadOf = ({
  id,
  companyId,
  productId,
}: Pick<ConfigurableProduct.ConfigurableProduct, "id" | "companyId" | "productId">): Payload => ({
  configurableProductId: id,
  companyId,
  productId,
});

/**
 * A configurable product was created.
 *
 * @example
 * ```ts
 * import * as ConfigurableProductEvent from "@thomasfosterau/effect-biz/configurator/ConfigurableProductEvent";
 *
 * console.log(ConfigurableProductEvent.Created.type, ConfigurableProductEvent.Created.version); // "configurator.configurable-product.created" 1
 * ```
 */
export const Created = DomainEvent.make("configurator.configurable-product.created", Payload);

/** A configurable product was updated. */
export const Updated = DomainEvent.make("configurator.configurable-product.updated", Payload);

/** A configurable product was archived. */
export const Archived = DomainEvent.make("configurator.configurable-product.archived", Payload);

/** A configurable product was restored. */
export const Restored = DomainEvent.make("configurator.configurable-product.restored", Payload);

/** The events of configurable products, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
