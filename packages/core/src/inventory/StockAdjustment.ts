/**
 * Stock adjustments: what a warehouse has is made what somebody found, with a
 * reason.
 *
 * An adjustment is a draft until it is submitted. One worth more than the
 * company's settings say waits for approval, by a policy of the workflow
 * module; the rest is posted at once.
 *
 * See {@link StockAdjustment} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Product from "../catalogue/Product.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as Lot from "./Lot.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of an adjustment in events, errors, policies and approvals. */
export const ENTITY = "StockAdjustment";

/** The kind of document that a company's `NumberSequence` numbers adjustments by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("inventory.adjustment");

/** An adjustment's id. */
export const AdjustmentId = Id.make("StockAdjustmentId");

/** An adjustment's id. */
export type AdjustmentId = typeof AdjustmentId.Type;

/** Where an adjustment is in its life. */
export const Status = Schema.Literals(["draft", "submitted", "posted", "rejected", "cancelled"]);

/** Where an adjustment is in its life. */
export type Status = typeof Status.Type;

/** How much more there is, or less when it is negative. */
export const Change = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => !BigDecimal.isZero(amount), {
    identifier: "StockChange",
    title: "Change",
    description: "A quantity that is not zero: less than zero for less",
    expected: "a quantity that is not zero",
  }),
);

/** How there is more or less of one variant in one location. */
export const AdjustmentLine = Schema.Struct({
  /** Its id. */
  id: StockRecord.LineId,
  /** Where. */
  locationId: Location.LocationId,
  /** Of what. */
  variantId: Product.VariantId,
  /** The lot or serial number of it. */
  lot: Schema.OptionFromNullOr(Lot.Named),
  /** How much more, or less. */
  change: Change,
  /** What one of the unit is worth, for more of it; as things are unless given. */
  unitCost: Schema.OptionFromNullOr(StockRecord.Cost),
  /** What is told apart of what it is worth, such as a cost centre or a project. */
  dimensions: DimensionSet.Field,
});

/** How there is more or less of one variant in one location. */
export type AdjustmentLine = typeof AdjustmentLine.Type;

/**
 * What a warehouse has, made what somebody found.
 *
 * @example
 * ```ts
 * import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
 *
 * console.log(StockAdjustment.documentType); // "inventory.adjustment"
 * ```
 */
export class StockAdjustment extends Schema.Class<
  StockAdjustment,
  { readonly brand: unique symbol }
>("@effect-biz/inventory/StockAdjustment/StockAdjustment")({
  /** Its id. */
  id: AdjustmentId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** Where it is in its life. */
  status: Status,
  /** Why, as a code of the host's. */
  reason: StockRecord.ReasonCode,
  /** What there is to say about it. */
  notes: Schema.OptionFromNullOr(StockRecord.Text),
  /** What there is more or less of. */
  lines: Schema.Array(AdjustmentLine),
  /** What it came to when it was submitted, more and less alike, in the base currency. */
  value: Schema.OptionFromNullOr(Money.Money),
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(StockRecord.Submission),
  /** What it was posted with. */
  postingId: Schema.OptionFromNullOr(StockMove.PostingId),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** How there is more or less of one variant, as a command gives it. */
export const LineInput = Schema.Struct({
  /** Where. */
  locationId: Location.LocationId,
  /** Of what. */
  variantId: Product.VariantId,
  /** The lot or serial number of it. */
  lot: Schema.optionalKey(Lot.Named),
  /** How much more, or less, in any unit of the product's. */
  change: Change,
  /** What one of the unit is worth. */
  unitCost: Schema.optionalKey(StockRecord.Cost),
  /** What is told apart of what it is worth, such as a cost centre or a project. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
});

/** How there is more or less of one variant, as a command gives it. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.Array(LineInput).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(StockRecord.maxLines),
);

/** An adjustment to create. */
export const CreateInput = Schema.Struct({
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** Why. */
  reason: StockRecord.ReasonCode,
  /** What there is to say about it. */
  notes: Schema.optionalKey(StockRecord.Text),
  /** What there is more or less of. */
  lines: Lines,
});

/** An adjustment to create. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft, or of one that was rejected. */
export const UpdateInput = Schema.Struct({
  /** Why. */
  reason: Schema.optionalKey(StockRecord.ReasonCode),
  /** What there is to say about it; `None` for nothing. */
  notes: Schema.optionalKey(Schema.OptionFromNullOr(StockRecord.Text)),
  /** What there is more or less of, in place of what it says. */
  lines: Schema.optionalKey(Lines),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;
