/**
 * A replenishment suggestion: something that stock or a plan needs, and what
 * to order of whom for it.
 *
 * | Status | Until |
 * | --- | --- |
 * | `open` | it is accepted or dismissed |
 * | `accepted`, `dismissed` | for good |
 *
 * See {@link Suggestion} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as SupplierProduct from "../catalogue/SupplierProduct.js";
import * as Currency from "../Currency.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as Schema from "effect/Schema";

/** The entity kind of a suggestion in events, errors and policies. */
export const ENTITY = "PurchaseSuggestion";

/** A suggestion's id. */
export const SuggestionId = Id.make("PurchaseSuggestionId");

/** A suggestion's id. */
export type SuggestionId = typeof SuggestionId.Type;

/** Where a suggestion is in its life. */
export const Status = Schema.Literals(["open", "accepted", "dismissed"]);

/** Where a suggestion is in its life. */
export type Status = typeof Status.Type;

/** What says that something is needed: stock that ran low, or a plan. */
export const Source = Schema.Literals(["replenishment", "planning"]);

/** What says that something is needed. */
export type Source = typeof Source.Type;

/** What to order of whom. */
export const Proposed = Schema.Struct({
  /** The supplier to turn to. */
  supplierId: Party.PartyId,
  /** Their terms. */
  supplierProductId: SupplierProduct.SupplierProductId,
  /** How much, in their unit: at least what is needed, their minimum, and a multiple of theirs. */
  quantity: Quantity.Quantity,
  /** What one of their unit costs. */
  unitPrice: Document.Price,
  /** What all of it costs. */
  total: Money.Money,
  /** The last day to order for it to be there in time. */
  orderBy: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** When it would arrive if it were ordered on the day it was suggested. */
  expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Whether that is after it is needed. */
  isLate: Schema.Boolean,
});

/** What to order of whom. */
export type Proposed = typeof Proposed.Type;

const needed = {
  /** What is needed. */
  variantId: Product.VariantId,
  /** The warehouse that needs it. */
  warehouseId: Document.Text,
  /** How much. */
  quantity: Document.PositiveQuantity,
};

/**
 * A suggestion.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
 *
 * console.log(Schema.is(Suggestion.Status)("open")); // true
 * ```
 */
export class Suggestion extends Schema.Class<Suggestion, { readonly brand: unique symbol }>(
  "@effect-biz/purchasing/Suggestion/Suggestion",
)({
  /** Its id. */
  id: SuggestionId,
  /** The company that is to buy. */
  companyId: Tenancy.CompanyId,
  /** What says that it is needed. */
  source: Source,
  /** The planning run that said so last. */
  run: Document.Text,
  ...needed,
  /** When it is needed. */
  neededBy: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What to order of whom; `None` when nobody has a price for it. */
  proposed: Schema.OptionFromNullOr(Proposed),
  /** The supplier of what is proposed. */
  supplierId: Schema.OptionFromNullOr(Party.PartyId),
  /** Where it is in its life. */
  status: Status,
  /** When it was accepted or dismissed. */
  settled: Schema.OptionFromNullOr(Document.Mark),
  /** The draft order it became. */
  orderId: Schema.OptionFromNullOr(Document.PurchaseOrderId),
  /** The draft requisition it became. */
  requisitionId: Schema.OptionFromNullOr(Document.PurchaseRequisitionId),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** Something that is needed. */
export const Need = Schema.Struct({
  ...needed,
  /** When it is needed: as soon as can be unless given. */
  neededBy: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Something that is needed. */
export type Need = typeof Need.Type;

/** What a planning run found to be needed. */
export const SuggestInput = Schema.Struct({
  /** The run. What it needs of a variant in a warehouse counts once. */
  run: Document.Text,
  /** What says so: stock that ran low, unless given. */
  source: Schema.optionalKey(Source),
  /** What is needed. */
  needs: Schema.Array(Need),
});

/** What a planning run found to be needed. */
export type SuggestInput = typeof SuggestInput.Type;

/** Which suggestions to accept, and what they become. */
export const AcceptInput = Schema.Struct({
  /** The suggestions. */
  ids: Schema.Array(SuggestionId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(Document.maxLines),
  ),
  /**
   * What they become: draft orders, one for each supplier, currency and
   * warehouse, or one draft requisition. Orders unless given.
   */
  as: Schema.optionalKey(Schema.Literals(["orders", "requisition"])),
});

/** Which suggestions to accept. */
export type AcceptInput = typeof AcceptInput.Type;

/** What to order of one supplier for one warehouse. */
export const Group = Schema.Struct({
  /** The supplier; `None` for what nobody has a price for. */
  supplierId: Schema.OptionFromNullOr(Party.PartyId),
  /** The warehouse. */
  warehouseId: Document.Text,
  /** The currency; `None` for what nobody has a price for. */
  currency: Schema.OptionFromNullOr(Currency.CurrencyCode),
  /** What all of it costs. */
  total: Schema.OptionFromNullOr(Money.Money),
  /** What to order. */
  suggestions: Schema.Array(Suggestion),
});

/** What to order of one supplier for one warehouse. */
export type Group = typeof Group.Type;

/** Which suggestions to dismiss. */
export const DismissInput = Schema.Struct({
  /** The suggestions. */
  ids: Schema.Array(SuggestionId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(Document.maxLines),
  ),
  /** Why. */
  reason: Schema.optionalKey(Document.Text),
});

/** Which suggestions to dismiss. */
export type DismissInput = typeof DismissInput.Type;

/** Which suggestions to find: those that meet every condition given. */
export interface SuggestionQuery extends Query.Query<Suggestion> {
  /** Any of these is to supply it. */
  readonly supplierIds?: ReadonlyArray<string>;
}
