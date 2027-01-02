/**
 * A purchase requisition: what somebody asks the company to buy, before it is
 * known of whom.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is submitted for approval |
 * | `submitted` | it is approved or rejected |
 * | `rejected` | it is revised, and a draft again |
 * | `approved` | every line is on a purchase order |
 * | `sourced` | it is closed |
 * | `closed` | for good |
 *
 * See {@link statusOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Category from "../catalogue/Category.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as DomainEvent from "../DomainEvent.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Extension from "../Extension.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The entity kind of a requisition in events, errors, policies and approvals. */
export const ENTITY = "PurchaseRequisition";

/** The kind of document that a company's `NumberSequence` numbers requisitions by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("purchasing.requisition");

/** A requisition's id. */
export const PurchaseRequisitionId = Document.PurchaseRequisitionId;

/** A requisition's id. */
export type PurchaseRequisitionId = typeof PurchaseRequisitionId.Type;

/** The id of a line of a requisition. */
export const LineId = Document.RequisitionLineId;

/** The id of a line of a requisition. */
export type LineId = typeof LineId.Type;

/** Where a requisition is in its life. */
export const Status = Schema.Literals([
  "draft",
  "submitted",
  "approved",
  "rejected",
  "sourced",
  "closed",
]);

/** Where a requisition is in its life. */
export type Status = typeof Status.Type;

/**
 * What a requisition came of: somebody asked (`manual`), stock ran low
 * (`replenishment`), a plan needs it (`planning`), or a customer bought what a
 * supplier ships (`dropship`).
 */
export const Source = Schema.Literals(["manual", "replenishment", "planning", "dropship"]);

/** What a requisition came of. */
export type Source = typeof Source.Type;

/** Something asked for. */
export const RequisitionLine = Schema.Struct({
  /** Its id. */
  id: LineId,
  /** The variant; `None` for something that is only described. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** The variant's product. */
  productId: Schema.OptionFromNullOr(Product.ProductId),
  /** The product's category, which an approval policy may ask for. */
  categoryId: Schema.OptionFromNullOr(Category.CategoryId),
  /** What it is. */
  description: Document.Text,
  /** How much of it. */
  quantity: Document.PositiveQuantity,
  /** What one is expected to cost. */
  estimatedPrice: Schema.OptionFromNullOr(Document.Price),
  /** Who to buy it of, if nobody knows better. */
  supplierId: Schema.OptionFromNullOr(Party.PartyId),
  /** Where it goes, when that is not where the rest does. */
  deliverTo: Schema.OptionFromNullOr(Document.Destination),
  /** A remark on it. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** The sales order's line it is for. */
  sales: Schema.OptionFromNullOr(Document.SalesLink),
  /** What its figures are told apart by, such as its cost centre: the lines of its order have them too. */
  dimensions: DimensionSet.Field,
  /** The request for quotation it is in. */
  rfqId: Schema.OptionFromNullOr(Document.RequestForQuotationId),
  /** The purchase order it is on. */
  orderId: Schema.OptionFromNullOr(Document.PurchaseOrderId),
});

/** Something asked for. */
export type RequisitionLine = typeof RequisitionLine.Type;

/** A purchase requisition. */
export class PurchaseRequisition extends Schema.Class<
  PurchaseRequisition,
  { readonly brand: unique symbol }
>("@effect-biz/purchasing/PurchaseRequisition/PurchaseRequisition")({
  /** Its id. */
  id: PurchaseRequisitionId,
  /** The company that is to buy. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** What it came of. */
  source: Source,
  /** Who asks. */
  requester: DomainEvent.ActorRef,
  /** The party that needs it, such as an employee. */
  requestedForId: Schema.OptionFromNullOr(Party.PartyId),
  ...Document.chargedFields,
  /** When it is needed. */
  neededBy: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Where it goes. */
  deliverTo: Schema.OptionFromNullOr(Document.Destination),
  /** Why it is needed. */
  justification: Schema.OptionFromNullOr(Document.Text),
  /** The currency of the estimates. */
  currency: Currency.CurrencyCode,
  /** What is asked for. */
  lines: Schema.Array(RequisitionLine),
  /** What the estimates come to. */
  total: Money.Money,
  /** Where it is in its life. */
  status: Status,
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(Document.Submission),
  /** When it was approved. */
  approved: Schema.OptionFromNullOr(Document.Mark),
  /** When it was rejected. */
  rejected: Schema.OptionFromNullOr(Document.Mark),
  /** When it was closed. */
  closed: Schema.OptionFromNullOr(Document.Mark),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a requisition's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
 *
 * const none = Option.none();
 * const mark = Option.some({ at: DateTime.makeUnsafe(0), by: "sam", reason: none });
 * const lines = [{ orderId: none }];
 * const draft = { lines, submission: none, approved: none, rejected: none, closed: none };
 * console.log(PurchaseRequisition.statusOf(draft)); // "draft"
 * console.log(PurchaseRequisition.statusOf({ ...draft, approved: mark })); // "approved"
 * ```
 */
export const statusOf = ({
  lines,
  submission,
  approved,
  rejected,
  closed,
}: Pick<PurchaseRequisition, "submission" | "approved" | "rejected" | "closed"> & {
  readonly lines: ReadonlyArray<Pick<RequisitionLine, "orderId">>;
}): Status => {
  if (Option.isSome(closed)) return "closed";
  if (Option.isSome(approved)) {
    return Array.every(lines, ({ orderId }) => Option.isSome(orderId)) ? "sourced" : "approved";
  }
  if (Option.isSome(submission)) return "submitted";
  return Option.isSome(rejected) ? "rejected" : "draft";
};

/**
 * A line to add: a variant from the catalogue, or a `description` of something
 * that is not in it. A variant's estimate and supplier are those of the best
 * offer there is, unless given.
 */
export const LineInput = Schema.Struct({
  /** The variant. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is, when it is not in the catalogue. */
  description: Schema.optionalKey(Document.Text),
  /** How much of it. */
  quantity: Document.PositiveQuantity,
  /** What one is expected to cost. */
  estimatedPrice: Schema.optionalKey(Document.Price),
  /** Who to buy it of, if nobody knows better. */
  supplierId: Schema.optionalKey(Party.PartyId),
  /** Where it goes, when that is not where the rest does. */
  deliverTo: Schema.optionalKey(Document.Destination),
  /** A remark on it. */
  note: Schema.optionalKey(Document.Text),
  /** The sales order's line it is for. */
  sales: Schema.optionalKey(Document.SalesLink),
  /** What its figures are told apart by, such as its cost centre: the lines of its order have them too. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
}).check(
  Schema.makeFilter(
    ({ variantId, description }) =>
      (variantId === undefined) !== (description === undefined) ||
      "Give a variant or a description, and not both",
    {
      identifier: "RequisitionLineInput",
      title: "Line",
      description: "A variant or a described thing",
      expected: "a variant or a described thing",
    },
  ),
);

/** A line to add. */
export type LineInput = typeof LineInput.Type;

/** What to change of a line: a field left out stays as it is, and `None` unsets one. */
export const LineUpdate = Schema.Struct({
  /** How much of it. */
  quantity: Schema.optionalKey(Document.PositiveQuantity),
  /** What it is: only of a line that is not in the catalogue. */
  description: Schema.optionalKey(Document.Text),
  /** What one is expected to cost. */
  estimatedPrice: Schema.optionalKey(Schema.OptionFromNullOr(Document.Price)),
  /** Who to buy it of. */
  supplierId: Schema.optionalKey(Schema.OptionFromNullOr(Party.PartyId)),
  /** Where it goes. */
  deliverTo: Schema.optionalKey(Schema.OptionFromNullOr(Document.Destination)),
  /** A remark on it. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** Its dimensions, in place of those it has. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
});

/** What to change of a line. */
export type LineUpdate = typeof LineUpdate.Type;

/** What a new requisition is given. */
export const CreateInput = Schema.Struct({
  /** What it came of: somebody asked, unless given. */
  source: Schema.optionalKey(Source),
  /** The party that needs it, such as an employee. */
  requestedForId: Schema.optionalKey(Party.PartyId),
  /** The department it is for. */
  department: Schema.optionalKey(Document.Text),
  /** The cost centre it is charged to. */
  costCentre: Schema.optionalKey(Document.Text),
  /** When it is needed. */
  neededBy: Schema.optionalKey(CalendarDate.CalendarDate),
  /** Where it goes. */
  deliverTo: Schema.optionalKey(Document.Destination),
  /** Why it is needed. */
  justification: Schema.optionalKey(Document.Text),
  /** The currency of the estimates: the company's unless given. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** What is asked for. */
  lines: Schema.optionalKey(Schema.Array(LineInput).check(Schema.isMaxLength(Document.maxLines))),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new requisition is given. */
export type CreateInput = typeof CreateInput.Type;

/** What of a draft can change, besides its lines. `None` unsets a field. */
export const UpdateInput = Schema.Struct({
  /** The party that needs it. */
  requestedForId: Schema.optionalKey(Schema.OptionFromNullOr(Party.PartyId)),
  /** The department it is for. */
  department: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** The cost centre it is charged to. */
  costCentre: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** When it is needed. */
  neededBy: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** Where it goes. */
  deliverTo: Schema.optionalKey(Schema.OptionFromNullOr(Document.Destination)),
  /** Why it is needed. */
  justification: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What of a draft can change. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which requisitions to find: those that meet every condition given. */
export interface PurchaseRequisitionQuery extends Query.Query<PurchaseRequisition> {
  /** Any of these asked. */
  readonly requesterIds?: ReadonlyArray<string>;
  /** Any of these needs it, supplies a line, or receives one. */
  readonly partyIds?: ReadonlyArray<string>;
}
