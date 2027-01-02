/**
 * A supplier's bill, or a credit note of theirs: what a company is charged,
 * by whom, and when it is to be paid.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is submitted |
 * | `submitted` | it is approved, or goes back to a draft |
 * | `approved` | it is voided |
 * | `voided` | for good |
 *
 * See {@link statusOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as PartySnapshot from "../party/PartySnapshot.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import * as Document from "../purchasing/Document.js";
import * as PurchaseOrder from "../purchasing/PurchaseOrder.js";
import * as Matching from "./Matching.js";
import type * as Query from "../Query.js";
import * as Calculation from "../tax/Calculation.js";
import * as Conversion from "../tax/Conversion.js";
import * as TaxCode from "../tax/TaxCode.js";
import * as Tenancy from "../Tenancy.js";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The kind of entity a bill is: what errors, events, policies and approvals name. */
export const ENTITY = "Bill";

/** The kind of document that a company's `NumberSequence` numbers bills by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("bills.bill");

/** The id of a bill. */
export const BillId = Id.make("BillId");

/** The id of a bill. */
export type BillId = typeof BillId.Type;

/** The id of a line of a bill. */
export const LineId = Id.make("BillLineId");

/** The id of a line of a bill. */
export type LineId = typeof LineId.Type;

/** What a supplier sent: a `bill` to pay, or a `credit` note that takes something off. */
export const Kind = Schema.Literals(["bill", "credit"]);

/** What a supplier sent. */
export type Kind = typeof Kind.Type;

/** Where a bill is in its life. */
export const Status = Schema.Literals(["draft", "submitted", "approved", "voided"]);

/** Where a bill is in its life. */
export type Status = typeof Status.Type;

/** The supplier's own number for it, as they wrote it. */
export const SupplierNumber = Document.Text.check(Schema.isMaxLength(100));

/** The supplier's own number for it. */
export type SupplierNumber = typeof SupplierNumber.Type;

/** What a line charges for: the `goods` of an order's line, or the `freight` to bring them. */
export const Part = Schema.Literals(["goods", "freight"]);

/** What a line charges for. */
export type Part = typeof Part.Type;

/** The line of a purchase order that something is charged for. */
export const OrderLink = Schema.Struct({
  /** The order. */
  orderId: PurchaseOrder.PurchaseOrderId,
  /** Its line. */
  lineId: PurchaseOrder.LineId,
  /** What of it. */
  part: Part,
});

/** The line of a purchase order that something is charged for. */
export type OrderLink = typeof OrderLink.Type;

/** A line of a bill. */
export class BillLine extends Schema.Class<BillLine, { readonly brand: unique symbol }>(
  "@effect-biz/bills/Bill/BillLine",
)({
  /** Its id. */
  id: LineId,
  /** What was ordered; `None` for what nobody ordered. */
  order: Schema.OptionFromNullOr(OrderLink),
  /** The variant that was ordered. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** What it is. */
  description: Document.Text,
  /** How much of it. */
  quantity: Document.PositiveQuantity,
  /** What one costs, before the discount. */
  unitPrice: Document.Price,
  /** What the supplier takes off. */
  discount: Schema.OptionFromNullOr(Product.Fraction),
  /** What it comes to, in whole minor units: with the tax where the bill's prices include it. */
  amount: Document.Price,
  /** Its tax category, which the company's tax rules may give a code. */
  taxCategory: Schema.OptionFromNullOr(Document.Text),
  /** Its tax code, in place of what the rules give. */
  taxCodeId: Schema.OptionFromNullOr(TaxCode.TaxCodeId),
  /** What kind of cost it is, for the company's account mapping: `"rent"`. */
  accountCategory: Schema.OptionFromNullOr(Document.Text),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: DimensionSet.Field,
}) {}

/** A supplier's bill, or a credit note of theirs, whose amounts take off instead. */
export class Bill extends Schema.Class<Bill, { readonly brand: unique symbol }>(
  "@effect-biz/bills/Bill/Bill",
)({
  /** Its id. */
  id: BillId,
  /** The company that is charged. */
  companyId: Tenancy.CompanyId,
  /** Whether it is a bill or a credit note. */
  kind: Kind,
  /** The return to the supplier that a credit note is for. */
  returnId: Schema.OptionFromNullOr(Document.PurchaseReturnId),
  /** The company's own number for it. */
  number: NumberSequence.DocumentNumber,
  /** The supplier. */
  supplierId: Party.PartyId,
  /** The supplier, as they were. */
  supplier: PartySnapshot.PartySnapshot,
  /** The supplier's own number for it. */
  supplierNumber: SupplierNumber,
  /** The currency of every amount but those in `base`. */
  currency: Currency.CurrencyCode,
  /** Whether the prices of its lines include the tax. */
  isTaxInclusive: Schema.Boolean,
  /** The day the supplier dated it, whose tax and exchange rates apply. */
  date: CalendarDate.CalendarDate,
  /** The code of the payment terms that say when it is to be paid. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  /** The day by which all of it is to be paid. */
  dueOn: CalendarDate.CalendarDate,
  /** What is to be paid when. */
  schedule: PaymentTerm.Schedule,
  /** What it charges for. */
  lines: Schema.Array(BillLine),
  /** The tax on it. */
  tax: Calculation.Calculation,
  /** What it comes to, with the tax. */
  total: Money.Money,
  /** What the supplier is in the company's accounts, which says what account it is owed on. */
  accountCategory: Schema.OptionFromNullOr(Document.Text),
  /** What it comes to in the company's base currency, and the rate. */
  base: Conversion.Conversion,
  /** A remark on it, for staff. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** Where it is in its life. */
  status: Status,
  /**
   * How it was further off from what was ordered and received than the company
   * lets through, when it was last submitted. `None` for a draft that changed
   * since, and for a credit note that names no return, which is matched to
   * nothing.
   */
  mismatches: Schema.OptionFromNullOr(Schema.Array(Matching.Mismatch)),
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(Document.Submission),
  /** When it was approved. */
  approved: Schema.OptionFromNullOr(Document.Mark),
  /** When an approver last rejected it. */
  rejected: Schema.OptionFromNullOr(Document.Mark),
  /** When it was voided. */
  voided: Schema.OptionFromNullOr(Document.Mark),
  /** Since when the company has been in dispute with the supplier about it, while it is. */
  disputed: Schema.OptionFromNullOr(Document.Mark),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * What a bill's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
 *
 * const none = Option.none();
 * const mark = Option.some({ at: DateTime.makeUnsafe(0), by: "sam", reason: none });
 * const draft = { submission: none, approved: none, voided: none };
 * console.log(Bill.statusOf(draft)); // "draft"
 * console.log(Bill.statusOf({ ...draft, approved: mark })); // "approved"
 * console.log(Bill.statusOf({ ...draft, approved: mark, voided: mark })); // "voided"
 * ```
 */
export const statusOf = ({
  submission,
  approved,
  voided,
}: Pick<Bill, "submission" | "approved" | "voided">): Status => {
  if (Option.isSome(voided)) return "voided";
  if (Option.isSome(approved)) return "approved";
  return Option.isSome(submission) ? "submitted" : "draft";
};

/**
 * A line as the supplier wrote it. One that names an order's line gets its
 * description, price, discount and tax category from there unless given; any
 * other needs a `description` and a `unitPrice`.
 */
export const LineInput = Schema.Struct({
  /** The order's line that it charges for. */
  order: Schema.optionalKey(OrderLink),
  /** What it is. */
  description: Schema.optionalKey(Document.Text),
  /** How much of it: of an order's goods, in the unit that they were ordered in. */
  quantity: Document.PositiveQuantity,
  /** What one costs, before the discount. */
  unitPrice: Schema.optionalKey(Document.Price),
  /** What the supplier takes off; given a price and no discount, nothing. */
  discount: Schema.optionalKey(Product.Fraction),
  /** What the supplier says it comes to, where that is not the price times the quantity. */
  amount: Schema.optionalKey(Document.Price),
  /** Its tax category. */
  taxCategory: Schema.optionalKey(Document.Text),
  /** Its tax code, in place of what the company's rules give. */
  taxCodeId: Schema.optionalKey(TaxCode.TaxCodeId),
  /** What kind of cost it is, for the company's account mapping. */
  accountCategory: Schema.optionalKey(Document.Text),
  /** What else its figures are told apart by: as the order's line is, unless given. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
}).check(
  Schema.makeFilter(
    ({ order, description, unitPrice }) =>
      order !== undefined ||
      (description !== undefined && unitPrice !== undefined) ||
      "What was not ordered needs a description and a price",
    {
      identifier: "BillLineInput",
      title: "Line",
      description: "What is charged for a line of an order, or something described with its price",
      expected: "a line of an order, or a description with a price",
    },
  ),
);

/** A line as the supplier wrote it. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.NonEmptyArray(LineInput).check(Schema.isMaxLength(Document.maxLines));

/** What a new bill is given. */
export const CreateInput = Schema.Struct({
  /** Whether it is a bill or a credit note: a bill unless given. */
  kind: Schema.optionalKey(Kind),
  /** The return that a credit note is for, which its lines' order has to have. */
  returnId: Schema.optionalKey(Document.PurchaseReturnId),
  /** The supplier. */
  supplierId: Party.PartyId,
  /** The supplier's own number for it. */
  supplierNumber: SupplierNumber,
  /** The day the supplier dated it. */
  date: CalendarDate.CalendarDate,
  /** The currency: the supplier's, or the company's, unless given. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** Whether the prices of its lines include the tax: they don't unless given. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** The code of the payment terms: the supplier's unless given. */
  paymentTerms: Schema.optionalKey(PaymentTerm.Code),
  /** A remark on it, for staff. */
  note: Schema.optionalKey(Document.Text),
  /** What it charges for. */
  lines: Lines,
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new bill is given. */
export type CreateInput = typeof CreateInput.Type;

/** What of a draft can change. What is left out stays, and `None` unsets a field. */
export const UpdateInput = Schema.Struct({
  /** The return that a credit note is for. */
  returnId: Schema.optionalKey(Schema.OptionFromNullOr(Document.PurchaseReturnId)),
  /** The supplier's own number for it. */
  supplierNumber: Schema.optionalKey(SupplierNumber),
  /** The day the supplier dated it. */
  date: Schema.optionalKey(CalendarDate.CalendarDate),
  /** Whether the prices of its lines include the tax. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** The code of the payment terms; without any, it is to be paid on its own day. */
  paymentTerms: Schema.optionalKey(Schema.OptionFromNullOr(PaymentTerm.Code)),
  /** A remark on it, for staff. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** All of what it charges for, in place of the lines there are. */
  lines: Schema.optionalKey(Lines),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What of a draft can change. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which bills to find: those that meet every condition given. */
export interface BillQuery extends Query.Query<Bill> {
  /** A line charges for any of these orders. */
  readonly orderIds?: ReadonlyArray<string>;
  /** It is a credit note for any of these returns. */
  readonly returnIds?: ReadonlyArray<string>;
  /** Whether the company disputes it. */
  readonly isDisputed?: boolean;
}
