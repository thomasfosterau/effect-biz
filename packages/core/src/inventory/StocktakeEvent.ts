/**
 * The events recorded of stocktakes, each at version 1. A payload carries
 * ids and amounts.
 *
 * See {@link Posted} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as DomainEvent from "../DomainEvent.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Stocktake from "./Stocktake.js";

const Named = Schema.Struct({
  stocktakeId: Stocktake.StocktakeId,
  number: NumberSequence.DocumentNumber,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
});

/** What every event says of a stocktake. */
export const payloadOf = (each: Stocktake.Stocktake): typeof Named.Type => ({
  stocktakeId: each.id,
  number: each.number,
  companyId: each.companyId,
  warehouseId: each.warehouseId,
});

/**
 * What a warehouse has was put right. Only what was not as expected is named.
 *
 * @example
 * ```ts
 * import * as StocktakeEvent from "@thomasfosterau/effect-biz/inventory/StocktakeEvent";
 *
 * console.log(StocktakeEvent.Posted.type); // "inventory.stocktake.posted"
 * ```
 */
export const Posted = DomainEvent.make(
  "inventory.stocktake.posted",
  Schema.Struct({
    ...Named.fields,
    differences: Schema.Array(
      Schema.Struct({
        locationId: Location.LocationId,
        variantId: Product.VariantId,
        /** How much more there was, or less, in the product's base unit. */
        by: Decimal.Decimal,
      }),
    ),
  }),
);

/** There is something to count. */
export const Opened = DomainEvent.make("inventory.stocktake.opened", Named);

/** Some of it was counted, or is to be counted again. */
export const Updated = DomainEvent.make("inventory.stocktake.updated", Named);

/** The differences wait for approval. */
export const Submitted = DomainEvent.make("inventory.stocktake.submitted", Named);

/** A stocktake was cancelled. */
export const Cancelled = DomainEvent.make("inventory.stocktake.cancelled", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Posted,
  Opened,
  Updated,
  Submitted,
  Cancelled,
]);
