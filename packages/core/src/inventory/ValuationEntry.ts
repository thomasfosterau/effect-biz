/**
 * An entry of what stock is worth: what a move, a landed cost or a
 * revaluation added to it or took from it. Entries are never changed, and add
 * up to what the stock is worth at any moment.
 *
 * See {@link ValuationEntry} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as Schema from "effect/Schema";

/** The entity kind of an entry in events, errors and policies. */
export const ENTITY = "ValuationEntry";

/** An entry's id. */
export const EntryId = Id.make("ValuationEntryId");

/** An entry's id. */
export type EntryId = typeof EntryId.Type;

/**
 * What an entry is of: stock that came `in` or went `out`, a `true-up` of
 * stock that left before it came in, a `landed` cost, or a `revaluation`.
 */
export const Kind = Schema.Literals(["in", "out", "true-up", "landed", "revaluation"]);

/** What an entry is of. */
export type Kind = typeof Kind.Type;

/**
 * An entry of what stock is worth.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as ValuationEntry from "@thomasfosterau/effect-biz/inventory/ValuationEntry";
 *
 * console.log(Schema.is(ValuationEntry.Kind)("true-up")); // true
 * ```
 */
export class ValuationEntry extends Schema.Class<ValuationEntry, { readonly brand: unique symbol }>(
  "@effect-biz/inventory/ValuationEntry/ValuationEntry",
)({
  /** Its id. */
  id: EntryId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** Of what. */
  variantId: Product.VariantId,
  /** What it is of. */
  kind: Kind,
  /** The move it is of. */
  moveId: Schema.OptionFromNullOr(StockMove.MoveId),
  /** Why the stock moved. */
  moveKind: Schema.OptionFromNullOr(StockMove.Kind),
  /** How the stock is valued. */
  method: Settings.Method,
  /** How much came in; less than nothing for what went out. */
  quantity: Decimal.Decimal,
  /** What one of it was valued at. */
  unitCost: Money.Money,
  /** What it added to what the stock is worth. */
  total: Money.Money,
  /** What was paid beyond that: an expense, not a part of what the stock is worth. */
  variance: Money.Money,
  /** Whether it is of stock that left before it came in, at a cost that may turn out otherwise. */
  isProvisional: Schema.Boolean,
  /** The product's category in the accounts. */
  accountCategory: Schema.OptionFromNullOr(StockRecord.Text),
  /** The document it is for. */
  source: Schema.OptionFromNullOr(StockRecord.Source),
  /** When it was posted. */
  postedAt: Schema.DateTimeUtcFromString,
  /** Who posted it, and when. */
  audit: Audit.AuditFields,
}) {}

/** Which valuation entries to find: those that meet every condition given. */
export interface ValuationEntryQuery extends Query.Query<ValuationEntry> {
  /** They are of one of these moves. */
  readonly moveIds?: ReadonlyArray<string>;
  /** They are for one of these documents. */
  readonly sourceIds?: ReadonlyArray<string>;
}
