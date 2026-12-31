/**
 * The events recorded of replenishment suggestions, each at version 1. A
 * payload carries ids, never what somebody wrote.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as AuditTrail from "../AuditTrail.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as Suggestion from "./Suggestion.js";

/** The payload of every event: which it is, and what it is for. */
const Named = Schema.Struct({
  suggestionId: Suggestion.SuggestionId,
  companyId: Tenancy.CompanyId,
  variantId: Product.VariantId,
  warehouseId: Schema.String,
});

/** What every event says of a suggestion. */
export const payloadOf = (each: Suggestion.Suggestion): typeof Named.Type => ({
  suggestionId: each.id,
  companyId: each.companyId,
  variantId: each.variantId,
  warehouseId: each.warehouseId,
});

/**
 * Something is needed, and there is a suggestion for it.
 *
 * @example
 * ```ts
 * import * as SuggestionEvent from "@thomasfosterau/effect-biz/purchasing/SuggestionEvent";
 *
 * console.log(SuggestionEvent.Created.type); // "purchasing.suggestion.created"
 * ```
 */
export const Created = DomainEvent.make("purchasing.suggestion.created", Named);

/** A later run changed what is needed. */
export const Updated = DomainEvent.make("purchasing.suggestion.updated", Named);

/** A suggestion became a line of a draft order or requisition. */
export const Accepted = DomainEvent.make(
  "purchasing.suggestion.accepted",
  Schema.Struct({
    ...Named.fields,
    orderId: Schema.OptionFromNullOr(Document.PurchaseOrderId),
    requisitionId: Schema.OptionFromNullOr(Document.PurchaseRequisitionId),
  }),
);

/** A suggestion was dismissed. */
export const Dismissed = DomainEvent.make("purchasing.suggestion.dismissed", Named);

/**
 * Every event of this module, for `AuditTrail.subscriber`: an accepted one
 * also in the trail of the order or requisition it is on.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  AuditTrail.tracked(Accepted, {
    touches: ({ orderId, requisitionId }) => [
      ...Array.map(Option.toArray(orderId), (entityId) => ({
        entityKind: PurchaseOrder.ENTITY,
        entityId,
      })),
      ...Array.map(Option.toArray(requisitionId), (entityId) => ({
        entityKind: PurchaseRequisition.ENTITY,
        entityId,
      })),
    ],
  }),
  Dismissed,
]);
