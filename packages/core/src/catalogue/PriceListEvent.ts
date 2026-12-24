/**
 * The events recorded of price lists, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as PriceList from "./PriceList.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  priceListId: PriceList.PriceListId,
  companyId: Tenancy.CompanyId,
});

/**
 * A price list was created.
 *
 * @example
 * ```ts
 * import * as PriceListEvent from "@thomasfosterau/effect-biz/catalogue/PriceListEvent";
 *
 * console.log(PriceListEvent.Created.type); // "catalogue.price-list.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.price-list.created", Named);

/** A price list changed. */
export const Updated = DomainEvent.make("catalogue.price-list.updated", Named);

/** A price list was archived. */
export const Archived = DomainEvent.make("catalogue.price-list.archived", Named);

/** A price list was restored. */
export const Restored = DomainEvent.make("catalogue.price-list.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
