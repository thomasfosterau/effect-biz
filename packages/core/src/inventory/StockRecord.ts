/**
 * What the documents of inventory have in common: the text, codes and amounts
 * they hold, the document that something was done for, and where stock moves
 * from and to.
 *
 * See {@link Place} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";
import * as Location from "./Location.js";
import * as Warehouse from "./Warehouse.js";

/** The most lines a document may have. */
export const maxLines = 500;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** An amount of stock of zero or more, in the product's base unit. */
export const Amount = Decimal.Decimal.check(
  Schema.makeFilter((amount: BigDecimal.BigDecimal) => !BigDecimal.isNegative(amount), {
    identifier: "StockAmount",
    title: "Amount",
    description: "A decimal of zero or more",
    expected: "a decimal of zero or more",
  }),
);

/** An amount of stock greater than zero, in the product's base unit. */
export const PositiveAmount = Decimal.Decimal.check(
  Schema.makeFilter((amount: BigDecimal.BigDecimal) => BigDecimal.isPositive(amount), {
    identifier: "PositiveStockAmount",
    title: "Positive amount",
    description: "A decimal greater than zero",
    expected: "a decimal greater than zero",
  }),
);

/** A quantity greater than zero. */
export const PositiveQuantity = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
    identifier: "StockQuantity",
    title: "Stock quantity",
    description: "A quantity greater than zero",
    expected: "a quantity greater than zero",
  }),
);

/** What something costs: zero or more. */
export const Cost = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "StockCostAmount",
    title: "Cost",
    description: "An amount of money of zero or more",
    expected: "an amount of money of zero or more",
  }),
);

/** Why something was done: a code of the host's own, such as `damage`. */
export const ReasonCode = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  Schema.isMaxLength(50),
).annotate({
  identifier: "StockReason",
  title: "Reason",
  description: "Why something was done: a code in lower case, with hyphens",
  examples: ["damage", "loss", "found", "correction"],
});

/** Why something was done. */
export type ReasonCode = typeof ReasonCode.Type;

/** When something was done, by whom, and why. */
export const Mark = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
  /** Why, where they said. */
  reason: Schema.OptionFromNullOr(Text),
});

/** When something was done, by whom, and why. */
export type Mark = typeof Mark.Type;

/** The id of a line of a document of this module. */
export const LineId = Id.make("StockLineId");

/** The id of a line of a document of this module. */
export type LineId = typeof LineId.Type;

/** An approval that a document waits for. */
export const Submission = Schema.Struct({
  /** The request of the workflow module. */
  requestId: ApprovalRequest.RequestId,
  /** When it was asked for. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who asked. */
  by: Schema.String,
});

/** An approval that a document waits for. */
export type Submission = typeof Submission.Type;

/** The document something was done for, and the line of it. */
export const Source = Schema.Struct({
  /** What it is, by its entity kind: `"PurchaseOrder"`, `"Shipment"`. */
  kind: Text,
  /** Its id. */
  id: Text,
  /** The line of it. */
  lineId: Schema.optionalKey(Text),
});

/** The document something was done for. */
export type Source = typeof Source.Type;

/**
 * What is outside every warehouse: where stock comes from and goes to. With
 * it every move has two ends, so what is held anywhere is the sum of moves.
 */
export const Outside = Schema.Literals(["supplier", "customer", "adjustment", "production"]);

/** What is outside every warehouse. */
export type Outside = typeof Outside.Type;

/**
 * One end of a move: a location of a warehouse, or outside.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
 *
 * const supplier: StockRecord.Place = { _tag: "Outside", outside: "supplier" };
 * console.log(Schema.is(StockRecord.Place)(supplier)); // true
 * ```
 */
export const Place = Schema.Union([
  Schema.TaggedStruct("Location", {
    /** The warehouse. */
    warehouseId: Warehouse.WarehouseId,
    /** The location in it. */
    locationId: Location.LocationId,
  }),
  Schema.TaggedStruct("Outside", {
    /** What is there. */
    outside: Outside,
  }),
]);

/** One end of a move. */
export type Place = typeof Place.Type;

/** A place in a warehouse. */
export type Inside = Extract<Place, { readonly _tag: "Location" }>;

/** Whether an end of a move is in a warehouse. */
export const isLocation = (place: Place): place is Inside => Predicate.isTagged(place, "Location");
