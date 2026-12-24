/**
 * The events recorded of price list items, each at version 1. A payload carries ids,
 * never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as PriceList from "./PriceList.js";
import * as PriceListItem from "./PriceListItem.js";

/** The payload of every event: which it is. */
const Named = Schema.Struct({
  priceListItemId: PriceListItem.PriceListItemId,
  priceListId: PriceList.PriceListId,
});

/**
 * A price list's item was created.
 *
 * @example
 * ```ts
 * import * as PriceListItemEvent from "@thomasfosterau/effect-biz/catalogue/PriceListItemEvent";
 *
 * console.log(PriceListItemEvent.Created.type); // "catalogue.price-list-item.created"
 * ```
 */
export const Created = DomainEvent.make("catalogue.price-list-item.created", Named);

/** A price list's item changed. */
export const Updated = DomainEvent.make("catalogue.price-list-item.updated", Named);

/** A price list's item was archived. */
export const Archived = DomainEvent.make("catalogue.price-list-item.archived", Named);

/** A price list's item was restored. */
export const Restored = DomainEvent.make("catalogue.price-list-item.restored", Named);

const touches = ({ priceListId }: typeof Named.Type) => [
  { entityKind: PriceList.ENTITY, entityId: priceListId },
];

/**
 * Every event of this module, for `AuditTrail.subscriber`: each also in the
 * trail of its price list.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Created, { touches }),
  AuditTrail.tracked(Updated, { touches }),
  AuditTrail.tracked(Archived, { touches }),
  AuditTrail.tracked(Restored, { touches }),
]);
