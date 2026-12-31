/**
 * The event recorded of moves, at version 1: one for all the moves that were
 * posted together. It carries ids and quantities.
 *
 * See {@link Posted} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as AuditTrail from "../AuditTrail.js";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";

/** The kind of aggregate that moves posted together are. */
export const AGGREGATE = "StockPosting";

/**
 * Stock moved, and the levels with it.
 *
 * @example
 * ```ts
 * import * as StockEvent from "@thomasfosterau/effect-biz/inventory/StockEvent";
 *
 * console.log(StockEvent.Posted.type); // "inventory.move.posted"
 * ```
 */
export const Posted = DomainEvent.make(
  "inventory.move.posted",
  Schema.Struct({
    postingId: StockMove.PostingId,
    companyId: Tenancy.CompanyId,
    kind: StockMove.Kind,
    source: Schema.OptionFromNullOr(StockRecord.Source),
    moves: Schema.Array(
      Schema.Struct({
        moveId: StockMove.MoveId,
        variantId: Product.VariantId,
        lotId: Schema.OptionFromNullOr(Lot.LotId),
        quantity: Decimal.Decimal,
        from: StockRecord.Place,
        to: StockRecord.Place,
      }),
    ),
    /** Where there is less than nothing now, which the company allows. */
    negative: Schema.Array(
      Schema.Struct({
        variantId: Product.VariantId,
        locationId: Location.LocationId,
        onHand: Decimal.Decimal,
      }),
    ),
  }),
);

/**
 * Every event of this module, for `AuditTrail.subscriber`: also in the trail
 * of the document stock moved for.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Posted, {
    touches: ({ source }) =>
      Array.map(Option.toArray(source), ({ kind, id }) => ({ entityKind: kind, entityId: id })),
  }),
]);
