/**
 * The events recorded of lots and serial numbers, each at version 1. A
 * payload carries ids.
 *
 * See {@link Registered} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Lot from "./Lot.js";

const Named = Schema.Struct({
  lotId: Lot.LotId,
  companyId: Tenancy.CompanyId,
  variantId: Product.VariantId,
  kind: Lot.Kind,
});

/** What every event says of a lot. */
export const payloadOf = ({ id, companyId, variantId, kind }: Lot.Lot): typeof Named.Type => ({
  lotId: id,
  companyId,
  variantId,
  kind,
});

/**
 * There is a new lot or serial number.
 *
 * @example
 * ```ts
 * import * as LotEvent from "@thomasfosterau/effect-biz/inventory/LotEvent";
 *
 * console.log(LotEvent.Registered.type); // "inventory.lot.registered"
 * ```
 */
export const Registered = DomainEvent.make("inventory.lot.registered", Named);

/** What is known of a lot or serial number changed. */
export const Updated = DomainEvent.make("inventory.lot.updated", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Registered,
  Updated,
]);
