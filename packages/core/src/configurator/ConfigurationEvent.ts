/**
 * The events recorded of configurations, each at version 1. A payload carries
 * ids, never what was chosen.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Configuration from "./Configuration.js";

const { fields } = Configuration.Configuration;

/** What every event says of a configuration. */
export const Payload = Schema.Struct({
  /** The configuration. */
  configurationId: fields.id,
  /** The company that sells and makes it. */
  companyId: fields.companyId,
  /** The product. */
  productId: fields.productId,
  /** The variant that it is. */
  variantId: fields.variantId,
  /** The bill of materials it is made by, once there is one. */
  billOfMaterialsId: fields.billOfMaterialsId,
  /** The routing it is made by, once there is one. */
  routingId: fields.routingId,
});

/** What every event says of a configuration. */
export type Payload = typeof Payload.Type;

/** What every event says of a configuration. */
export const payloadOf = ({
  id,
  companyId,
  productId,
  variantId,
  billOfMaterialsId,
  routingId,
}: Configuration.Configuration): Payload => ({
  configurationId: id,
  companyId,
  productId,
  variantId,
  billOfMaterialsId,
  routingId,
});

/**
 * Something was chosen for the first time, and has a variant.
 *
 * @example
 * ```ts
 * import * as ConfigurationEvent from "@thomasfosterau/effect-biz/configurator/ConfigurationEvent";
 *
 * console.log(ConfigurationEvent.Created.type); // "configurator.configuration.created"
 * ```
 */
export const Created = DomainEvent.make("configurator.configuration.created", Payload);

/** How it is made was worked out: for the first time, or again after the product's model changed. */
export const Specified = DomainEvent.make("configurator.configuration.specified", Payload);

/** The events of configurations, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Specified,
]);
