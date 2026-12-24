/**
 * What a company's stock of a variant is worth, in its base currency: layers
 * of what came in and what each cost.
 *
 * Under `average` and `standard` there is one layer. Stock that left before
 * it came in is owed, at what the last of it cost, and is put right when more
 * arrives.
 *
 * See {@link valueOf} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of what stock is worth in events, errors and policies. */
export const ENTITY = "StockCost";

/** The id of what stock of a variant is worth. */
export const CostId = Id.make("StockCostId");

/** The id of what stock of a variant is worth. */
export type CostId = typeof CostId.Type;

/** What is left of something that came in. */
export const Layer = Schema.Struct({
  /** The move it came in with; `None` where several are one. */
  moveId: Schema.OptionFromNullOr(StockMove.MoveId),
  /** When it came in. */
  receivedAt: Schema.DateTimeUtcFromString,
  /** How much came in. */
  received: StockRecord.PositiveAmount,
  /** How much of it is left. */
  quantity: StockRecord.PositiveAmount,
  /** What that is worth. */
  value: Decimal.Decimal,
});

/** What is left of something that came in. */
export type Layer = typeof Layer.Type;

/** Stock that left before it came in. */
export const Owed = Schema.Struct({
  /** How much. */
  quantity: StockRecord.Amount,
  /** What it was valued at when it left. */
  value: Decimal.Decimal,
});

/** Stock that left before it came in. */
export type Owed = typeof Owed.Type;

/** What a company's stock of a variant is worth. */
export class StockCost extends Schema.Class<StockCost, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/StockCost/StockCost",
)({
  /** Its id. */
  id: CostId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** What it is of. */
  variantId: Product.VariantId,
  /** How it is valued. */
  method: Settings.Method,
  /** The company's base currency, which every value is in. */
  currency: Currency.CurrencyCode,
  /** The product's base unit, which every quantity is in. */
  unit: Quantity.UnitCode,
  /** What is there, oldest first. */
  layers: Schema.Array(Layer),
  /** What left before it came in. */
  owed: Owed,
  /** What one is to cost, for the `standard` method. */
  standard: Schema.OptionFromNullOr(StockRecord.Amount),
  /** What one of the last that came in cost. */
  last: Schema.OptionFromNullOr(StockRecord.Amount),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** How much stock is valued: what is there, less what is owed. */
export const quantityOf = ({
  layers,
  owed,
}: Pick<StockCost, "layers" | "owed">): BigDecimal.BigDecimal =>
  BigDecimal.subtract(BigDecimal.sumAll(layers.map(({ quantity }) => quantity)), owed.quantity);

/**
 * What all of it is worth.
 *
 * @example
 * ```ts
 * import { BigDecimal } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as StockCost from "@thomasfosterau/effect-biz/inventory/StockCost";
 *
 * const owed = { quantity: Decimal.make("2"), value: Decimal.make("9") };
 * console.log(BigDecimal.format(StockCost.valueOf({ layers: [], owed }))); // "-9"
 * ```
 */
export const valueOf = ({
  layers,
  owed,
}: Pick<StockCost, "layers" | "owed">): BigDecimal.BigDecimal =>
  BigDecimal.subtract(BigDecimal.sumAll(layers.map(({ value }) => value)), owed.value);

/** A standard cost to set. */
export const StandardInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** Of what. */
  variantId: Product.VariantId,
  /** What one of the base unit is to cost, in the company's base currency. */
  cost: StockRecord.Cost,
});

/** A standard cost to set. */
export type StandardInput = typeof StandardInput.Type;

/** How a company's stock is to be valued from now on. */
export const RevalueInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The method of everything else. */
  method: Settings.Method,
  /** The method of what is in a category, by the category's id. */
  categories: Schema.optionalKey(Settings.Valuation.fields.categories),
  /** Why, for whoever audits it. */
  reason: StockRecord.Text,
});

/** How a company's stock is to be valued from now on. */
export type RevalueInput = typeof RevalueInput.Type;

/** What a landed cost is shared out by. */
export const Basis = Schema.Literals(["quantity", "value", "weight"]);

/** What a landed cost is shared out by. */
export type Basis = typeof Basis.Type;

/** A cost of getting goods here: freight, duty, insurance. */
export const LandInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The postings the goods came in with. */
  postingIds: Schema.NonEmptyArray(StockMove.PostingId),
  /** What it cost. */
  cost: StockRecord.Cost,
  /** What it is shared out by. */
  basis: Basis,
  /** The document that says so, such as the carrier's bill. */
  source: Schema.optionalKey(StockRecord.Source),
});

/** A cost of getting goods here. */
export type LandInput = typeof LandInput.Type;

/** What a variant's stock was worth. */
export const ReportLine = Schema.Struct({
  /** Of what. */
  variantId: Product.VariantId,
  /** How much there was, in the product's base unit. */
  quantity: Decimal.Decimal,
  /** What it was worth, in the report's currency. */
  value: Decimal.Decimal,
});

/** What a variant's stock was worth. */
export type ReportLine = typeof ReportLine.Type;

/** What a company's stock was worth at a moment. */
export const Report = Schema.Struct({
  /** The moment. */
  at: Schema.DateTimeUtcFromString,
  /** The company's base currency. */
  currency: Currency.CurrencyCode,
  /** By variant. */
  lines: Schema.Array(ReportLine),
  /** All of it. */
  total: Decimal.Decimal,
});

/** What a company's stock was worth at a moment. */
export type Report = typeof Report.Type;

/** Which report is wanted. */
export const ReportInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The moment: now unless given. */
  at: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** Of what: everything unless given. */
  variantIds: Schema.optionalKey(
    Schema.Array(Product.VariantId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(StockRecord.maxLines),
    ),
  ),
});

/** Which report is wanted. */
export type ReportInput = typeof ReportInput.Type;
