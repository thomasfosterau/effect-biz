/**
 * The events recorded of warehouses, each at version 1. A payload carries
 * ids.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Warehouse from "./Warehouse.js";

const Named = Schema.Struct({
  warehouseId: Warehouse.WarehouseId,
  companyId: Tenancy.CompanyId,
});

/** What every event says of a warehouse. */
export const payloadOf = ({ id, companyId }: Warehouse.Warehouse): typeof Named.Type => ({
  warehouseId: id,
  companyId,
});

/**
 * There is a new warehouse, with its first locations.
 *
 * @example
 * ```ts
 * import * as WarehouseEvent from "@thomasfosterau/effect-biz/inventory/WarehouseEvent";
 *
 * console.log(WarehouseEvent.Created.type); // "inventory.warehouse.created"
 * ```
 */
export const Created = DomainEvent.make("inventory.warehouse.created", Named);

/** A warehouse changed. */
export const Updated = DomainEvent.make("inventory.warehouse.updated", Named);

/** A warehouse was archived: nothing goes to it any more. */
export const Archived = DomainEvent.make("inventory.warehouse.archived", Named);

/** An archived warehouse was restored. */
export const Restored = DomainEvent.make("inventory.warehouse.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
