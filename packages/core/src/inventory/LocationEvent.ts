/**
 * The events recorded of locations, each at version 1. A payload carries
 * ids.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Warehouse from "./Warehouse.js";
import * as Schema from "effect/Schema";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";

const Named = Schema.Struct({
  locationId: Location.LocationId,
  warehouseId: Location.WarehouseId,
  companyId: Tenancy.CompanyId,
});

/** What every event says of a location. */
export const payloadOf = ({
  id,
  warehouseId,
  companyId,
}: Location.Location): typeof Named.Type => ({
  locationId: id,
  warehouseId,
  companyId,
});

/**
 * There is a new location.
 *
 * @example
 * ```ts
 * import * as LocationEvent from "@thomasfosterau/effect-biz/inventory/LocationEvent";
 *
 * console.log(LocationEvent.Created.type); // "inventory.location.created"
 * ```
 */
export const Created = DomainEvent.make("inventory.location.created", Named);

/** A location changed. */
export const Updated = DomainEvent.make("inventory.location.updated", Named);

/** A location was archived: nothing goes to it any more. */
export const Archived = DomainEvent.make("inventory.location.archived", Named);

/** An archived location was restored. */
export const Restored = DomainEvent.make("inventory.location.restored", Named);

const touches = ({ warehouseId }: typeof Named.Type) => [
  { entityKind: Warehouse.ENTITY, entityId: warehouseId },
];

/**
 * Every event of this module, for `AuditTrail.subscriber`: each also in the
 * trail of its warehouse.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Created, { touches }),
  AuditTrail.tracked(Updated, { touches }),
  AuditTrail.tracked(Archived, { touches }),
  AuditTrail.tracked(Restored, { touches }),
]);
