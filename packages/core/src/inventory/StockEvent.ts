/**
 * The event recorded of moves, at version 1: one for all the moves that were
 * posted together. It carries ids and quantities.
 *
 * See {@link Posted} for an example.
 *
 * @module
 */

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
    type: StockMove.Type,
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
