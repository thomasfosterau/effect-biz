/**
 * Goods a customer sends back: a return authorisation (an RMA) against an
 * order, what comes of each line, and what is credited.
 *
 * | Status | Until |
 * | --- | --- |
 * | `requested` | it is approved or rejected |
 * | `approved` | all of it is received, or staff say no more is coming |
 * | `received` | it is completed: credited, and replaced where that was asked for |
 * | `completed`, `rejected` | for good |
 *
 * See {@link SalesReturn} for an example.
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
import * as Percentage from "../Percentage.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Fields from "./internal/fields.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";
import * as SalesOrder from "./SalesOrder.js";

/** The entity kind of a return in events, errors and policies. */
export const ENTITY = "SalesReturn";

/** The kind of document that a company's `NumberSequence` numbers returns by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("sales.return");

/** A return's id. */
export const SalesReturnId = Fields.SalesReturnId;

/** A return's id. */
export type SalesReturnId = typeof SalesReturnId.Type;

/** The id of a line of a return. */
export const ReturnLineId = Id.make("SalesReturnLineId");

/** The id of a line of a return. */
export type ReturnLineId = typeof ReturnLineId.Type;

/** Where a return is in its life. */
export const Status = Schema.Literals([
  "requested",
  "approved",
  "received",
  "completed",
  "rejected",
]);

/** Where a return is in its life. */
export type Status = typeof Status.Type;

/**
 * What comes of goods that are sent back: `restock` puts them on sale again
 * and `scrap` does not, both for credit; `replace` sends the same again for
 * nothing; `repair` mends them and sends them back, so they stay sold.
 */
export const Disposition = Schema.Literals(["restock", "scrap", "replace", "repair"]);

/** What comes of goods that are sent back. */
export type Disposition = typeof Disposition.Type;

/** Why something is sent back: a code of the host's own, such as `damaged`. */
export const ReasonCode = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  Schema.isMaxLength(50),
).annotate({
  identifier: "ReturnReason",
  title: "Reason",
  description: "Why something is sent back: a code in lower case, with hyphens",
  examples: ["damaged", "wrong-size"],
});

/** Why something is sent back. */
export type ReasonCode = typeof ReasonCode.Type;

/** Some of an order's line that is sent back. */
export const ReturnLine = Schema.Struct({
  /** Its id. */
  id: ReturnLineId,
  /** The order's line. */
  lineId: Line.LineId,
  /** The variant, if the catalogue has it. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** What it is, as the order says. */
  description: Line.Text,
  /** How much is to come back, in the line's unit. */
  quantity: Quantity.Quantity,
  /** How much has, in the same unit. */
  received: SalesOrder.Charge.fields.quantity,
  /** Why. */
  reason: ReasonCode,
  /** What comes of it. */
  disposition: Disposition,
  /** What the customer or staff say about it. */
  note: Schema.OptionFromNullOr(Line.Text),
});

/** Some of an order's line that is sent back. */
export type ReturnLine = typeof ReturnLine.Type;

/** What a return is credited. */
export const ReturnCredit = Schema.Struct({
  /** What to credit of each line of the order, before the fee. */
  charges: Schema.Array(SalesOrder.Charge),
  /** What is kept of it for restocking. */
  fee: Money.Money,
  /** What the customer gets back before tax, or with it when the order's prices have it. */
  total: Money.Money,
});

/** What a return is credited. */
export type ReturnCredit = typeof ReturnCredit.Type;

/**
 * A return.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
 *
 * const isReason = Schema.is(SalesReturn.ReasonCode);
 * console.log(isReason("wrong-size"), isReason("Wrong size")); // true false
 * ```
 */
export class SalesReturn extends Schema.Class<SalesReturn, { readonly brand: unique symbol }>(
  "@effect-biz/sales/SalesReturn/SalesReturn",
)({
  /** Its id. */
  id: SalesReturnId,
  /** The company that sold it. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The order it is against. */
  orderId: SalesOrder.SalesOrderId,
  /** The customer. */
  customerId: Party.PartyId,
  /** Where it is in its life. */
  status: Status,
  /** What is sent back. */
  lines: Schema.Array(ReturnLine),
  /** When it was approved, and by whom. */
  approved: Schema.OptionFromNullOr(Quotation.Mark),
  /** When it was completed or rejected, by whom and why. */
  closed: Schema.OptionFromNullOr(Quotation.Mark),
  /** What it is credited, once it is completed. */
  credit: Schema.OptionFromNullOr(ReturnCredit),
  /** The order that replaces some of it. */
  replacementOrderId: Schema.OptionFromNullOr(SalesOrder.SalesOrderId),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** What a customer wants to send back of an order. */
export const RequestInput = Schema.Struct({
  /** The order. */
  orderId: SalesOrder.SalesOrderId,
  /** What of it. */
  lines: Schema.Array(
    Schema.Struct({
      /** The order's line. */
      lineId: Line.LineId,
      /** How much, in the line's unit. */
      quantity: Line.PositiveDecimal,
      /** Why. */
      reason: ReasonCode,
      /** What is to come of it. */
      disposition: Disposition,
      /** Anything else to say. */
      note: Schema.optionalKey(Line.Text),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(Line.maxLines)),
});

/** What a customer wants to send back of an order. */
export type RequestInput = typeof RequestInput.Type;

/** What came back. */
export const ReceiveInput = Schema.Struct({
  /** What came of each line. */
  lines: Schema.Array(
    Schema.Struct({
      /** The return's line. */
      id: ReturnLineId,
      /** How much came, in the line's unit. */
      quantity: Line.PositiveDecimal,
      /** What comes of the line now that it was looked at. Only its first receipt may say so. */
      disposition: Schema.optionalKey(Disposition),
    }),
  ),
  /** Whether nothing more is coming; it is not waited for once all of it came. */
  isLast: Schema.optionalKey(Schema.Boolean),
});

/** What came back. */
export type ReceiveInput = typeof ReceiveInput.Type;

/** How to settle a return. */
export const CompleteInput = Schema.Struct({
  /** What is kept of the credit of what is restocked; none for `null`, the host's own unless given. */
  restockingFee: Schema.optionalKey(Schema.OptionFromNullOr(Percentage.Percentage)),
  /** Anything to say about it. */
  reason: Schema.optionalKey(Line.Text),
});

/** How to settle a return. */
export type CompleteInput = typeof CompleteInput.Type;

/** Which returns to find: those that meet every condition given. */
export type SalesReturnQuery = Query.Query<SalesReturn>;
