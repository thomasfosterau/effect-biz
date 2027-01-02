/**
 * A move of stock from one place to another: a row of the ledger. A move is
 * never changed or taken away; what was wrong is put right by a move back.
 *
 * Every quantity is in the product's base unit, with what was entered beside
 * it.
 *
 * See {@link StockMove} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as IncomingStock from "./IncomingStock.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as Reservation from "./Reservation.js";
import * as StockRecord from "./StockRecord.js";
import * as Schema from "effect/Schema";

/** The entity kind of a move in events, errors and policies. */
export const ENTITY = "StockMove";

/** A move's id. */
export const MoveId = Id.make("StockMoveId");

/** A move's id. */
export type MoveId = typeof MoveId.Type;

/** The id that the moves posted together share. */
export const PostingId = Id.make("StockPostingId");

/** The id that the moves posted together share. */
export type PostingId = typeof PostingId.Type;

/** The kind of document that an issue is for when the company keeps the goods as an asset. */
export const CAPITALISED = "Asset";

/** The kinds of document that post moves of their own. What one posted is not taken back apart from it. */
export const documents: ReadonlyArray<string> = [
  "StockReceipt",
  "StockTransfer",
  "StockAdjustment",
  "Stocktake",
  "Shipment",
  "WorkOrder",
  CAPITALISED,
];

/** Why stock moves that somebody posts. */
const Posted = Schema.Literals([
  "receipt",
  "issue",
  "transfer",
  "adjustment",
  "production-consume",
  "production-output",
  "return",
  "scrap",
]);

/** Why stock moves. What is `opening` was there when the company began to keep its stock here. */
export const Kind = Schema.Literals([...Posted.literals, "opening"]);

/** Why stock moves. */
export type Kind = typeof Kind.Type;

/**
 * A move of one variant, and of one lot of it.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
 *
 * console.log(Schema.is(StockMove.Kind)("receipt")); // true
 * ```
 */
export class StockMove extends Schema.Class<StockMove, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/StockMove/StockMove",
)({
  /** Its id. */
  id: MoveId,
  /** The company whose stock moved. */
  companyId: Tenancy.CompanyId,
  /** What it was posted with. */
  postingId: PostingId,
  /** Why it moved. */
  kind: Kind,
  /** What moved. */
  variantId: Product.VariantId,
  /** The lot or serial number of it. */
  lotId: Schema.OptionFromNullOr(Lot.LotId),
  /** How much, in the product's base unit. */
  quantity: StockRecord.PositiveQuantity,
  /** How much, as it was entered. */
  entered: StockRecord.PositiveQuantity,
  /** Where it was. */
  from: StockRecord.Place,
  /** Where it is. */
  to: StockRecord.Place,
  /** The document it was for. */
  source: Schema.OptionFromNullOr(StockRecord.Source),
  /** Why, as a code of the host's. */
  reason: Schema.OptionFromNullOr(StockRecord.ReasonCode),
  /** What is told apart of what it cost, if it was sold, lost, found or scrapped. */
  dimensions: DimensionSet.OptionalField,
  /** The move this one takes back. */
  reversesId: Schema.OptionFromNullOr(MoveId),
  /** When it was posted. */
  postedAt: Schema.DateTimeUtcFromString,
  /** Who posted it, and when. */
  audit: Audit.AuditFields,
}) {}

/** Something to move. */
export const Line = Schema.Struct({
  /** Why it moves, where the lines of a posting differ. */
  kind: Schema.optionalKey(Posted),
  /** The line of the document it is for. */
  sourceLineId: Schema.optionalKey(StockRecord.Text),
  /** What to move. */
  variantId: Product.VariantId,
  /** How much, in any unit of the product's. */
  quantity: StockRecord.PositiveQuantity,
  /** The lot or serial number: needed where the product's stock is told apart. */
  lotId: Schema.optionalKey(Lot.LotId),
  /** The lot by its code, in place of its id. One that is not known is registered. */
  lot: Schema.optionalKey(Lot.Named),
  /** Where it is. */
  from: StockRecord.Place,
  /** Where it goes. */
  to: StockRecord.Place,
  /**
   * What one of the unit entered cost, where it comes from outside; what the
   * rest is worth unless given.
   */
  unitCost: Schema.optionalKey(StockRecord.Cost),
  /** What is told apart of what it cost, such as a cost centre or a project. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /**
   * What the stock was promised by: it counts as having left. Only for a work
   * order that the posting is for.
   */
  reservationId: Schema.optionalKey(Reservation.ReservationId),
  /**
   * What the stock was expected as: it counts as having come, and costs what
   * that says unless given. Only for a work order that the posting is for.
   */
  incomingId: Schema.optionalKey(IncomingStock.IncomingId),
  /**
   * Whom the stock was brought for: of those that wait for it where it goes,
   * they have it first. The rest is shared out as ever.
   */
  bringsFor: Schema.optionalKey(
    Schema.Struct({
      /** The kind of document. */
      demand: Reservation.Demand,
      /** The document. */
      documentId: StockRecord.Text,
      /** The line of it; any of them unless given. */
      lineId: Schema.optionalKey(StockRecord.Text),
    }),
  ),
});

/** Something to move. */
export type Line = typeof Line.Type;

/** Moves to post together: all of them, or none. */
export const PostInput = Schema.Struct({
  /** The company whose stock moves. */
  companyId: Tenancy.CompanyId,
  /** Why it moves. */
  kind: Posted,
  /** The document it is for. */
  source: Schema.optionalKey(StockRecord.Source),
  /** Why, as a code of the host's. */
  reason: Schema.optionalKey(StockRecord.ReasonCode),
  /** What moves. */
  lines: Schema.Array(Line).check(Schema.isMinLength(1), Schema.isMaxLength(StockRecord.maxLines)),
});

/** Moves to post together. */
export type PostInput = typeof PostInput.Type;

/** Some of one variant that was there when a company began to keep its stock here. */
export const OpeningLine = Schema.Struct({
  /** What it is. */
  variantId: Product.VariantId,
  /** How much, in any unit of the product's. */
  quantity: StockRecord.PositiveQuantity,
  /** The lot or serial number: needed where the product's stock is told apart. One that is not known is registered. */
  lot: Schema.optionalKey(Lot.Named),
  /** The warehouse it is in. */
  warehouseId: Location.WarehouseId,
  /** The location in it: where the warehouse keeps its stock unless given. */
  locationId: Schema.optionalKey(Location.LocationId),
  /** What one of the unit cost, in the company's base currency. Give this or `value`. */
  unitCost: Schema.optionalKey(StockRecord.Cost),
  /** What all of it is worth, in the company's base currency. */
  value: Schema.optionalKey(StockRecord.Cost),
  /** When it came in, for stock that leaves in the order it came: the day of the opening unless given. */
  receivedOn: Schema.optionalKey(CalendarDate.CalendarDate),
}).check(
  Schema.makeFilter(({ unitCost, value }) => (unitCost === undefined) !== (value === undefined), {
    identifier: "OpeningLine",
    title: "Opening stock",
    description: "Some opening stock, with its unit cost or its value",
    expected: "a unit cost or a value, and not both",
  }),
);

/** Some of one variant that was there when a company began to keep its stock here. */
export type OpeningLine = typeof OpeningLine.Type;

/** What a company had when it began to keep its stock here, or some of it. */
export const OpenInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The day that it began, which the stock is posted at the start of. */
  on: CalendarDate.CalendarDate,
  /** What there was. */
  lines: Schema.Array(OpeningLine).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(StockRecord.maxLines),
  ),
});

/** What a company had when it began to keep its stock here. */
export type OpenInput = typeof OpenInput.Type;

/** Moves to take back. */
export const ReverseInput = Schema.Struct({
  /** The posting whose moves to take back. */
  postingId: PostingId,
  /** Why, as a code of the host's. */
  reason: Schema.optionalKey(StockRecord.ReasonCode),
});

/** Moves to take back. */
export type ReverseInput = typeof ReverseInput.Type;

/** What was posted. */
export const Posting = Schema.Struct({
  /** The id the moves share. */
  id: PostingId,
  /** The moves. */
  moves: Schema.Array(StockMove),
});

/** What was posted. */
export type Posting = typeof Posting.Type;

/** Which moves to find: those that meet every condition given. */
export interface StockMoveQuery extends Query.Query<StockMove> {
  /** They are of one of these lots. */
  readonly lotIds?: ReadonlyArray<string>;
  /** They are from or to one of these locations. */
  readonly locationIds?: ReadonlyArray<string>;
  /** They are for one of these documents. */
  readonly sourceIds?: ReadonlyArray<string>;
  /** They take back one of these. */
  readonly reversesIds?: ReadonlyArray<string>;
}
