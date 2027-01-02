/**
 * Accepted goods that a company sends back to the supplier: which lines of an
 * order, how much of each and why, and what the supplier is to do about it.
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | the goods leave, or it is cancelled |
 * | `sent` | the supplier credited all of it, where they are to |
 * | `credited` | a credit note for it is voided |
 * | `cancelled` | for good |
 *
 * What was rejected when it arrived never counted as received, and needs no
 * return here.
 *
 * See {@link PurchaseReturn} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Product from "../catalogue/Product.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";

/** The entity kind of a return in events, errors and policies. */
export const ENTITY = "PurchaseReturn";

/** The kind of document that a company's `NumberSequence` numbers returns by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("purchasing.return");

/** A return's id. */
export const PurchaseReturnId = Document.PurchaseReturnId;

/** A return's id. */
export type PurchaseReturnId = typeof PurchaseReturnId.Type;

/** The id of a line of a return. */
export const ReturnLineId = Id.make("PurchaseReturnLineId");

/** The id of a line of a return. */
export type ReturnLineId = typeof ReturnLineId.Type;

/** Where a return is in its life. */
export const Status = Schema.Literals(["draft", "sent", "credited", "cancelled"]);

/** Where a return is in its life. */
export type Status = typeof Status.Type;

/** What the supplier is to do: take it off what is owed, or send the same again. */
export const Resolution = Document.Resolution;

/** What the supplier is to do. */
export type Resolution = typeof Resolution.Type;

const line = {
  /** The order's line. */
  lineId: PurchaseOrder.LineId,
  /** How much, in the line's unit or the product's base unit. */
  quantity: Document.PositiveQuantity,
  /** Why. */
  reason: Document.ReasonCode,
};

/** Some of an order's line that goes back. A line may go back in several, such as one for each lot. */
export const ReturnLine = Schema.Struct({
  /** Its id. */
  id: ReturnLineId,
  ...line,
  /** How the order's line arrived: only `goods` are taken out of stock. */
  kind: PurchaseOrder.Kind,
  /** The variant, if the catalogue has it. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** What it is, as the order says. */
  description: Document.Text,
  /** Where in the warehouse it is taken from, when that matters. */
  locationId: Schema.OptionFromNullOr(Document.Text),
  /** The lot or serial number of it, where the product's stock is told apart. */
  lot: Schema.OptionFromNullOr(Document.Text),
  /** What there is to say about it. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** What the supplier is expected to credit, before tax: nothing for what is replaced. */
  credit: Money.Money,
});

/** Some of an order's line that goes back. */
export type ReturnLine = typeof ReturnLine.Type;

/** A credit note for some of a return, as finance says. */
export const Credit = Schema.Struct({
  /** Finance's own reference of it. */
  reference: Document.Text,
  /** When it was recorded. */
  at: Schema.DateTimeUtcFromString,
  /** What of each of the order's lines. */
  lines: Schema.Array(PurchaseOrder.BilledLine),
});

/** A credit note for some of a return. */
export type Credit = typeof Credit.Type;

/**
 * A return to a supplier.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
 *
 * const isResolution = Schema.is(PurchaseReturn.Resolution);
 * console.log(isResolution("credit"), isResolution("refund")); // true false
 * ```
 */
export class PurchaseReturn extends Schema.Class<PurchaseReturn, { readonly brand: unique symbol }>(
  "@effect-biz/purchasing/PurchaseReturn/PurchaseReturn",
)({
  /** Its id. */
  id: PurchaseReturnId,
  /** The company that sends it back. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The order it is of. */
  orderId: PurchaseOrder.PurchaseOrderId,
  /** The supplier. */
  supplierId: Party.PartyId,
  /** The supplier's own reference of it, such as the number they authorised it by. */
  supplierReference: Schema.OptionFromNullOr(Document.Text),
  /** The warehouse it leaves from, by inventory's id. */
  warehouseId: Schema.OptionFromNullOr(Document.Text),
  /** Where it is in its life. */
  status: Status,
  /** What the supplier is to do. */
  resolution: Resolution,
  /** What goes back. */
  lines: Schema.Array(ReturnLine),
  /** What the supplier is expected to credit, before tax. */
  credit: Money.Money,
  /** The credit notes for it; `None` until finance has one. */
  credits: Schema.OptionFromNullOr(Schema.NonEmptyArray(Credit)),
  /** When the goods left, and who sent them. */
  sent: Schema.OptionFromNullOr(Document.Mark),
  /** When it was cancelled, by whom and why. */
  cancelled: Schema.OptionFromNullOr(Document.Mark),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** Some of an order's line to send back. */
export const LineInput = Schema.Struct({
  ...line,
  /** Where in the warehouse to take it from: where it keeps its stock unless given. */
  locationId: Schema.optionalKey(Document.Text),
  /** The lot or serial number of it, needed where the product's stock is told apart. */
  lot: Schema.optionalKey(Document.Text),
  /** What there is to say about it. */
  note: Schema.optionalKey(Document.Text),
});

/** Some of an order's line to send back. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.Array(LineInput).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(Document.maxLines),
);

/** What to send back of an order. */
export const CreateInput = Schema.Struct({
  /** The order. */
  orderId: PurchaseOrder.PurchaseOrderId,
  /** What of it. */
  lines: Lines,
  /** What the supplier is to do: credit it unless given. */
  resolution: Schema.optionalKey(Resolution),
  /** The warehouse it leaves from: the one the order went to unless given. */
  warehouseId: Schema.optionalKey(Document.Text),
  /** The supplier's own reference of it. */
  supplierReference: Schema.optionalKey(Document.Text),
});

/** What to send back of an order. */
export type CreateInput = typeof CreateInput.Type;

/** What of a draft can change. `None` unsets a field. */
export const UpdateInput = Schema.Struct({
  /** What goes back, in place of all there was. */
  lines: Schema.optionalKey(Lines),
  /** What the supplier is to do. */
  resolution: Schema.optionalKey(Resolution),
  /** The warehouse it leaves from. */
  warehouseId: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** The supplier's own reference of it. */
  supplierReference: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
});

/** What of a draft can change. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which returns to find: those that meet every condition given. */
export type PurchaseReturnQuery = Query.Query<PurchaseReturn>;
