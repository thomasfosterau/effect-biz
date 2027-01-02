/**
 * A purchase order: what a company buys of one supplier, what of it arrived,
 * and what of it was billed.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is submitted for approval |
 * | `submitted` | it is approved, or goes back to a draft |
 * | `approved` | it is sent |
 * | `sent` | some of it arrives |
 * | `partially-received` | all that was not cancelled is accepted |
 * | `received` | it is closed |
 * | `closed` | it is reopened |
 * | `cancelled` | for good |
 *
 * See {@link statusOf} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as SupplierProduct from "../catalogue/SupplierProduct.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as PartySnapshot from "../party/PartySnapshot.js";
import * as PaymentTerm from "../payment-terms/PaymentTerm.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/** The entity kind of a purchase order in events, errors, policies and approvals. */
export const ENTITY = "PurchaseOrder";

/** The kind of document that a company's `NumberSequence` numbers purchase orders by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("purchasing.order");

/** A purchase order's id. */
export const PurchaseOrderId = Document.PurchaseOrderId;

/** A purchase order's id. */
export type PurchaseOrderId = typeof PurchaseOrderId.Type;

/** The id of a line of a purchase order. */
export const LineId = Id.make("PurchaseOrderLineId");

/** The id of a line of a purchase order. */
export type LineId = typeof LineId.Type;

/** Where an order is in its life. */
export const Status = Schema.Literals([
  "draft",
  "submitted",
  "approved",
  "sent",
  "partially-received",
  "received",
  "closed",
  "cancelled",
]);

/** Where an order is in its life. */
export type Status = typeof Status.Type;

/**
 * How a line arrives: inventory receives `goods`, a supplier ships `dropship`
 * goods to the customer, and whatever is not kept in stock is received on the
 * order itself, `direct`.
 */
export const Kind = Schema.Literals(["goods", "dropship", "direct"]);

/** How a line arrives. */
export type Kind = typeof Kind.Type;

/** A line of a purchase order. What arrived and what was billed is in its own unit. */
export class OrderLine extends Schema.Class<OrderLine, { readonly brand: unique symbol }>(
  "@effect-biz/purchasing/PurchaseOrder/OrderLine",
)({
  /** Its id. */
  id: LineId,
  /** How it arrives. */
  kind: Kind,
  /** The variant bought; `None` for a line that is only described. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** The variant's product. */
  productId: Schema.OptionFromNullOr(Product.ProductId),
  /** The supplier's terms it was priced by. */
  supplierProductId: Schema.OptionFromNullOr(SupplierProduct.SupplierProductId),
  /** The supplier's code for it. */
  supplierSku: Schema.OptionFromNullOr(Schema.String),
  /** What it is, for the supplier. */
  description: Document.Text,
  /** A remark on it for the supplier. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** How much of it is ordered; what was cancelled is not in it. */
  quantity: Quantity.NonNegativeQuantity,
  /** How much was cancelled. */
  cancelled: Document.Amount,
  /** What one of the quantity's unit holds, in the product's base unit. */
  contents: Schema.OptionFromNullOr(Quantity.Quantity),
  /** What one of the quantity's unit costs, before the discount. */
  unitPrice: Document.Price,
  /** What the supplier takes off. */
  discount: Schema.OptionFromNullOr(Product.Fraction),
  /** What the supplier charges to bring it. */
  freight: Schema.OptionFromNullOr(Document.Price),
  /** What it comes to, before tax. */
  total: Money.Money,
  /** Its tax category, for whoever works out the tax. */
  taxCategory: Schema.OptionFromNullOr(Document.Text),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: DimensionSet.Field,
  /** When it is expected. */
  expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** How much arrived and was accepted. */
  received: Document.Amount,
  /** How much arrived and waits for an inspection. */
  held: Document.Amount,
  /** How much arrived and was rejected. */
  rejected: Document.Amount,
  /** How much finance has bills for, less what was credited. */
  billed: Decimal.Decimal,
  /** What those bills come to, before tax. */
  billedAmount: Money.Money,
  /** The requisition's line it is bought for. */
  requisition: Schema.OptionFromNullOr(Document.RequisitionLink),
  /** The sales order's line it is bought for. */
  sales: Schema.OptionFromNullOr(Document.SalesLink),
}) {}

/**
 * What was found of some goods: `accepted`, `held` until somebody inspects
 * them, or `rejected`, to go back to the supplier.
 */
export const Outcome = Schema.Literals(["accepted", "held", "rejected"]);

/** What was found of some goods. */
export type Outcome = typeof Outcome.Type;

/** Some of a line that arrived. */
export const ReceivedLine = Schema.Struct({
  /** The order's line. */
  lineId: LineId,
  /** How much, in the line's unit or the product's base unit. */
  quantity: Document.PositiveQuantity,
  /** What was found of it. */
  outcome: Outcome,
  /** Why it was held or rejected. */
  reason: Schema.OptionFromNullOr(Document.ReasonCode),
});

/** Some of a line that arrived. */
export type ReceivedLine = typeof ReceivedLine.Type;

/**
 * What a {@link Receipt} says: goods or work `arrived`, the supplier `shipped`
 * to the customer, or what was held was `inspected`.
 */
export const ReceiptKind = Schema.Literals(["arrived", "shipped", "inspected"]);

/** What a receipt says. */
export type ReceiptKind = typeof ReceiptKind.Type;

/** What arrived of an order at once. */
export const Receipt = Schema.Struct({
  /** What it says. */
  kind: ReceiptKind,
  /** The reference of who says so, such as a delivery's number. Each counts once. */
  reference: Document.Text,
  /** When it was recorded. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who recorded it. */
  by: Schema.String,
  /** What of each line. */
  lines: Schema.Array(ReceivedLine),
});

/** What arrived of an order at once. */
export type Receipt = typeof Receipt.Type;

/** Some of a line that a supplier billed or credited. */
export const BilledLine = Schema.Struct({
  /** The order's line. */
  lineId: LineId,
  /** How much, in the line's unit or the product's base unit. */
  quantity: Quantity.NonNegativeQuantity,
  /** What it comes to, before tax. */
  amount: Document.Price,
});

/** Some of a line that a supplier billed or credited. */
export type BilledLine = typeof BilledLine.Type;

/** A supplier's bill, or credit note, as finance says. */
export const Bill = Schema.Struct({
  /** Which of them it is. */
  kind: Schema.Literals(["bill", "credit"]),
  /** Finance's own reference. Each counts once. */
  reference: Document.Text,
  /** When it was recorded. */
  at: Schema.DateTimeUtcFromString,
  /** What of each line. */
  lines: Schema.Array(BilledLine),
});

/** A supplier's bill, or credit note. */
export type Bill = typeof Bill.Type;

/** How much of something was paid, as finance says. */
export const PaymentStatus = Schema.Literals(["unpaid", "partially-paid", "paid"]);

/** How much of something was paid. */
export type PaymentStatus = typeof PaymentStatus.Type;

/** How much of a bill was paid, as finance last said. */
export const Payment = Schema.Struct({
  /** The bill's `reference`. */
  reference: Document.Text,
  /** How much of the whole bill, whatever else it is for. */
  status: PaymentStatus,
});

/** How much of a bill was paid. */
export type Payment = typeof Payment.Type;

/** One thing that an amendment changed, as text. */
export const Change = Schema.Struct({
  /** The line, unless it is of the whole order. */
  lineId: Schema.OptionFromNullOr(LineId),
  /** The field, or `line` for a line that is new. */
  field: Schema.String,
  /** What it was. */
  from: Schema.OptionFromNullOr(Schema.String),
  /** What it is. */
  to: Schema.OptionFromNullOr(Schema.String),
});

/** One thing that an amendment changed. */
export type Change = typeof Change.Type;

/** A change to an order that was sent. */
export const Amendment = Schema.Struct({
  /** The order's revision since. The one that was sent first is 1. */
  revision: Schema.Int,
  /** When it was made, by whom and why. */
  made: Document.Mark,
  /** What changed. */
  changes: Schema.Array(Change),
});

/** A change to an order that was sent. */
export type Amendment = typeof Amendment.Type;

const changeable = {
  /** A remark on the whole of it for the supplier. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** The supplier's own reference. */
  supplierReference: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** When it is expected. */
  expectedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
};

/** What to change of a line: a field left out stays as it is, and `None` unsets one. */
export const LineUpdate = Schema.Struct({
  /** How much of it, in the line's unit. */
  quantity: Schema.optionalKey(Document.PositiveDecimal),
  /** The price of one of its unit. */
  unitPrice: Schema.optionalKey(Document.Price),
  /** What the supplier takes off. */
  discount: Schema.optionalKey(Schema.OptionFromNullOr(Product.Fraction)),
  /** What the supplier charges to bring it. */
  freight: Schema.optionalKey(Schema.OptionFromNullOr(Document.Price)),
  /** Its tax category. */
  taxCategory: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** What else its figures are told apart by, in place of all that it has. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** A remark on it for the supplier. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** When it is expected. */
  expectedOn: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
});

/** What to change of a line. */
export type LineUpdate = typeof LineUpdate.Type;

/** What an amendment changes of the lines there are. */
const LineChanges = Schema.Array(Schema.Struct({ lineId: LineId, ...LineUpdate.fields }));

/** An amendment that waits for approval, as it costs more than was approved. */
export const Proposal = Schema.Struct({
  ...Document.Submission.fields,
  /** Why it is made. */
  reason: Schema.OptionFromNullOr(Document.Text),
  /** What it changes of the order. */
  header: Schema.Struct(changeable),
  /** What it changes of its lines. */
  lines: LineChanges,
  /** The lines it adds. */
  added: Schema.Array(OrderLine),
  /** What the order would come to. */
  total: Money.Money,
});

/** An amendment that waits for approval. */
export type Proposal = typeof Proposal.Type;

/** An approval that was given. */
export const Approval = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who gave it, or of who submitted an order that needed nobody. */
  by: Schema.String,
  /** The most the order may come to without another. */
  total: Money.Money,
});

/** An approval that was given. */
export type Approval = typeof Approval.Type;

/** What the lines of an order come to, before tax. */
export const Totals = Schema.Struct({
  /** What the goods and the work cost. */
  subtotal: Money.Money,
  /** What bringing them costs. */
  freight: Money.Money,
  /** Both. */
  total: Money.Money,
});

/** What the lines of an order come to. */
export type Totals = typeof Totals.Type;

/**
 * The reference of the receipt and the bill that stand for what was received
 * and billed of an order in the system that had it before this one.
 */
export const carriedOverReference = "effect-biz:carried-over";

/** A purchase order. */
export class PurchaseOrder extends Schema.Class<PurchaseOrder, { readonly brand: unique symbol }>(
  "@effect-biz/purchasing/PurchaseOrder/PurchaseOrder",
)({
  /** Its id. */
  id: PurchaseOrderId,
  /** The company that buys. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The supplier. */
  supplierId: Party.PartyId,
  /** The supplier, as they were. */
  supplier: PartySnapshot.PartySnapshot,
  /** The supplier's own reference. */
  supplierReference: Schema.OptionFromNullOr(Document.Text),
  /** Its number in the system that it was brought in from. */
  formerNumber: Schema.OptionFromNullOr(Document.Text).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeedNone),
  ),
  /** Where it goes. */
  deliverTo: Schema.OptionFromNullOr(Document.Destination),
  /** The customer it goes to, as they were. */
  shipTo: Schema.OptionFromNullOr(PartySnapshot.PartySnapshot),
  /** The currency of every price. */
  currency: Currency.CurrencyCode,
  /** The day it is priced on. */
  orderedOn: CalendarDate.CalendarDate,
  /** When it is expected, where its lines do not say. */
  expectedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The code of the payment terms that say when it is to be paid. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  ...Document.chargedFields,
  /** A remark on the whole of it for the supplier. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** The request for quotation it was awarded in. */
  rfqId: Schema.OptionFromNullOr(Document.RequestForQuotationId),
  /** What is bought. */
  lines: Schema.Array(OrderLine),
  /** What the lines come to. */
  totals: Totals,
  /** Where it is in its life. */
  status: Status,
  /** The approval it waits for. */
  submission: Schema.OptionFromNullOr(Document.Submission),
  /** The approval it has. */
  approved: Schema.OptionFromNullOr(Approval),
  /** When an approver last rejected it, or an amendment to it. */
  rejected: Schema.OptionFromNullOr(Document.Mark),
  /** When it was sent to the supplier. */
  sent: Schema.OptionFromNullOr(Document.Mark),
  /** When the whole of it was cancelled. */
  cancelled: Schema.OptionFromNullOr(Document.Mark),
  /** When it was closed. */
  closed: Schema.OptionFromNullOr(Document.Mark),
  /** An amendment that waits for approval. */
  proposal: Schema.OptionFromNullOr(Proposal),
  /** What changed since it was sent. */
  amendments: Schema.Array(Amendment),
  /** What arrived. */
  receipts: Schema.Array(Receipt),
  /** What was billed. */
  bills: Schema.Array(Bill),
  /** How much of each bill was paid; `None` until finance says so of one. */
  payments: Schema.OptionFromNullOr(Schema.NonEmptyArray(Payment)),
  /** How much of what was billed so far was paid, as {@link paymentStatusOf} says. */
  paymentStatus: Schema.OptionFromNullOr(PaymentStatus),
  /** Whether more of a line was accepted than was billed. */
  hasUnbilled: Schema.Boolean,
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

const isPositive = (amount: BigDecimal.BigDecimal) => BigDecimal.isPositive(amount);

/**
 * What an order's status is, given the rest of it.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 * import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 *
 * const none = Option.none();
 * const sent = Option.some({ at: DateTime.makeUnsafe(0), by: "sam", reason: none });
 * const line = (received: string) => ({
 *   quantity: new Quantity.Quantity({
 *     amount: Decimal.make("10"),
 *     unit: Quantity.UnitCode.make("EA"),
 *   }),
 *   received: Decimal.make(received),
 *   held: Decimal.make("0"),
 * });
 * const statusOf = (received: string) =>
 *   PurchaseOrder.statusOf({
 *     lines: [line(received)],
 *     submission: none,
 *     approved: none,
 *     sent,
 *     cancelled: none,
 *     closed: none,
 *   });
 * console.log(statusOf("0"), statusOf("4"), statusOf("10")); // sent partially-received received
 * ```
 */
export const statusOf = ({
  lines,
  submission,
  approved,
  sent,
  cancelled,
  closed,
}: Pick<PurchaseOrder, "submission" | "approved" | "sent" | "cancelled" | "closed"> & {
  readonly lines: ReadonlyArray<Pick<OrderLine, "quantity" | "received" | "held">>;
}): Status => {
  if (Option.isSome(cancelled)) return "cancelled";
  if (Option.isSome(closed)) return "closed";
  if (Option.isNone(sent)) {
    if (Option.isSome(approved)) return "approved";
    return Option.isSome(submission) ? "submitted" : "draft";
  }
  if (
    Array.every(lines, ({ quantity, received }) =>
      BigDecimal.isGreaterThanOrEqualTo(received, quantity.amount),
    )
  ) {
    return "received";
  }
  return Array.some(lines, ({ received, held }) => isPositive(received) || isPositive(held))
    ? "partially-received"
    : "sent";
};

/** How much of a line another system had received and billed, in the line's unit. */
export interface CarriedOver {
  readonly received: BigDecimal.BigDecimal;
  readonly billed: BigDecimal.BigDecimal;
}

/**
 * How much of a line was received and billed in the system that had its order
 * before this one, in the line's unit: nothing for an order that was made here.
 *
 * @example
 * ```ts
 * import * as BigDecimal from "effect/BigDecimal";
 * import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 *
 * const lineId = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const { received } = PurchaseOrder.carriedOverOf({ receipts: [], bills: [] }, lineId);
 * console.log(BigDecimal.format(received)); // "0"
 * ```
 */
export const carriedOverOf = (
  { receipts, bills }: Pick<PurchaseOrder, "receipts" | "bills">,
  lineId: LineId,
): CarriedOver => {
  const amountIn = (
    documents: ReadonlyArray<{
      readonly reference: string;
      readonly lines: ReadonlyArray<Pick<BilledLine, "lineId" | "quantity">>;
    }>,
  ) =>
    BigDecimal.sumAll(
      Array.flatMap(documents, ({ reference, lines }) =>
        reference === carriedOverReference
          ? Array.map(
              Array.filter(lines, (each) => each.lineId === lineId),
              ({ quantity }) => quantity.amount,
            )
          : [],
      ),
    );
  return { received: amountIn(receipts), billed: amountIn(bills) };
};

/**
 * How much of what an order was billed so far was paid: `None` until finance
 * has said so of a bill, and when no bill asks for anything. A bill that was
 * credited under its own reference, as one that is voided is, does not count,
 * and neither does what another system had before this one.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 * import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
 *
 * const quantity = new Quantity.Quantity({
 *   amount: Decimal.make("1"),
 *   unit: Quantity.UnitCode.make("EA"),
 * });
 * const amount = Money.make(Decimal.make("80"), Currency.make("AUD"));
 * const lineId = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const bill = (reference: string): PurchaseOrder.Bill => ({
 *   kind: "bill",
 *   reference,
 *   at: DateTime.makeUnsafe(0),
 *   lines: [{ lineId, quantity, amount }],
 * });
 * const payments = Option.some([{ reference: "B-1", status: "paid" }] as const);
 * const one = PurchaseOrder.paymentStatusOf({ bills: [bill("B-1")], payments });
 * const two = PurchaseOrder.paymentStatusOf({ bills: [bill("B-1"), bill("B-2")], payments });
 * console.log(Option.getOrNull(one), Option.getOrNull(two)); // paid partially-paid
 * ```
 */
export const paymentStatusOf = ({
  bills,
  payments,
}: Pick<PurchaseOrder, "bills" | "payments">): Option.Option<PaymentStatus> =>
  Option.flatMap(payments, (said) => {
    const isUndone = ({ reference }: Bill) =>
      Array.some(bills, (each) => each.kind === "credit" && each.reference === reference);
    const statuses = Array.map(
      Array.filter(
        bills,
        (bill) =>
          bill.kind === "bill" &&
          bill.reference !== carriedOverReference &&
          !isUndone(bill) &&
          Array.some(bill.lines, ({ amount }) => isPositive(amount.amount)),
      ),
      ({ reference }) =>
        Option.match(
          Array.findFirst(said, (each) => each.reference === reference),
          { onNone: (): PaymentStatus => "unpaid", onSome: ({ status }) => status },
        ),
    );
    return Option.map(Array.head(statuses), (first) =>
      Array.every(statuses, (status) => status === first) ? first : "partially-paid",
    );
  });

/**
 * A line to add: a variant from the catalogue, or a `description` of something
 * that is not in it, with its `unitPrice`.
 *
 * A variant without a `unitPrice` is bought on the supplier's terms: in their
 * unit, at least their minimum and in their multiples, at their price.
 */
export const LineInput = Schema.Struct({
  /** The variant bought. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is, when it is not in the catalogue. */
  description: Schema.optionalKey(Document.Text),
  /** How much of it. */
  quantity: Document.PositiveQuantity,
  /** The price of one, in place of the supplier's terms. */
  unitPrice: Schema.optionalKey(Document.Price),
  /** What the supplier takes off. */
  discount: Schema.optionalKey(Product.Fraction),
  /** What the supplier charges to bring it. */
  freight: Schema.optionalKey(Document.Price),
  /** Its tax category: the product's unless given. */
  taxCategory: Schema.optionalKey(Document.Text),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** A remark on it for the supplier. */
  note: Schema.optionalKey(Document.Text),
  /** When it is expected: as the supplier's lead time says unless given. */
  expectedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The sales order's line that the supplier ships to the customer for. */
  sales: Schema.optionalKey(Document.SalesLink),
}).check(
  Schema.makeFilter(
    ({ variantId, description, unitPrice }) => {
      if ((variantId === undefined) === (description === undefined)) {
        return "Give a variant or a description, and not both";
      }
      return variantId !== undefined || unitPrice !== undefined || "A described line needs a price";
    },
    {
      identifier: "PurchaseLineInput",
      title: "Line",
      description: "A variant or a described thing, with a price where no terms give one",
      expected: "a variant or a described thing with its price",
    },
  ),
);

/** A line to add. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.Array(LineInput).check(Schema.isMaxLength(Document.maxLines));

/** What a new order is given, but for its supplier and lines. */
export const headerFields = {
  /** The currency: the supplier's, or the company's, unless given. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** Where it goes. */
  deliverTo: Schema.optionalKey(Document.Destination),
  /** When it is expected, where its lines do not say. */
  expectedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The supplier's own reference. */
  supplierReference: Schema.optionalKey(Document.Text),
  /** The code of the payment terms that say when it is to be paid: the supplier's unless given. */
  paymentTerms: Schema.optionalKey(PaymentTerm.Code),
  /** The department it is for. */
  department: Schema.optionalKey(Document.Text),
  /** The cost centre it is charged to. */
  costCentre: Schema.optionalKey(Document.Text),
  /** A remark on the whole of it for the supplier. */
  note: Schema.optionalKey(Document.Text),
};

/** What a new order is given. */
export const CreateInput = Schema.Struct({
  /** The supplier. */
  supplierId: Party.PartyId,
  ...headerFields,
  /** What is bought. */
  lines: Schema.optionalKey(Lines),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new order is given. */
export type CreateInput = typeof CreateInput.Type;

/** A line of an order that another system had, at the price agreed on there. */
export const CarriedLine = Schema.Struct({
  /** The variant bought. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is, when it is not in the catalogue. */
  description: Schema.optionalKey(Document.Text),
  /** How much of it was ordered, without what was cancelled. */
  quantity: Document.PositiveQuantity,
  /** The price of one, before the discount. */
  unitPrice: Document.Price,
  /** What the supplier takes off. */
  discount: Schema.optionalKey(Product.Fraction),
  /** What the supplier is still to charge to bring it. */
  freight: Schema.optionalKey(Document.Price),
  /** Its tax category: the product's unless given. */
  taxCategory: Schema.optionalKey(Document.Text),
  /** What the company tells its figures apart by. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** A remark on it for the supplier. */
  note: Schema.optionalKey(Document.Text),
  /** When the rest is expected: as the supplier's lead time says unless given. */
  expectedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** How much of it was accepted already, or shipped to the customer, in its unit. */
  received: Schema.optionalKey(Document.Amount),
  /** How much of it was billed and not credited, in its unit. */
  billed: Schema.optionalKey(Document.Amount),
}).check(
  Schema.makeFilter(
    ({ variantId, description, quantity, received, billed }) => {
      if ((variantId === undefined) === (description === undefined)) {
        return "Give a variant or a description, and not both";
      }
      return Array.filterMap(Record.toEntries({ received, billed }), ([field, done]) =>
        done === undefined || BigDecimal.isLessThanOrEqualTo(done, quantity.amount)
          ? Result.failVoid
          : Result.succeed({ path: [field], issue: "That is more than was ordered" }),
      );
    },
    {
      identifier: "PurchaseCarriedLine",
      title: "Carried line",
      description: "A variant or a described thing, of which no more was done than was ordered",
      expected: "a variant or a described thing, of which no more was done than was ordered",
    },
  ),
);

/** A line of an order that another system had. */
export type CarriedLine = typeof CarriedLine.Type;

/**
 * An order that another system had, and that is still to be finished here. The
 * supplier has it already: what was received and billed of each line was so
 * there, and only the rest is still to come.
 */
export const CarryOverInput = Schema.Struct({
  /** The supplier. */
  supplierId: Party.PartyId,
  ...headerFields,
  /** Its number there. */
  formerNumber: Document.Text,
  /** The day it was ordered. */
  orderedOn: CalendarDate.CalendarDate,
  /** What was bought. */
  lines: Schema.Array(CarriedLine).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(Document.maxLines),
  ),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** An order that another system had. */
export type CarryOverInput = typeof CarryOverInput.Type;

/** What turning a requisition into orders is given. */
export const FromRequisitionInput = Schema.Struct({
  /** The lines to order: all that are not ordered or out for quotation unless given. */
  lineIds: Schema.optionalKey(
    Schema.Array(Document.RequisitionLineId).check(Schema.isMinLength(1)),
  ),
  /** Who to order them of: each line's own supplier unless given. */
  supplierId: Schema.optionalKey(Party.PartyId),
});

/** What turning a requisition into orders is given. */
export type FromRequisitionInput = typeof FromRequisitionInput.Type;

/** What of a draft can change, besides its lines. `None` unsets a field. */
export const UpdateInput = Schema.Struct({
  ...changeable,
  /** Where it goes. */
  deliverTo: Schema.optionalKey(Schema.OptionFromNullOr(Document.Destination)),
  /** The code of the payment terms that say when it is to be paid. */
  paymentTerms: Schema.optionalKey(Schema.OptionFromNullOr(PaymentTerm.Code)),
  /** The department it is for. */
  department: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** The cost centre it is charged to. */
  costCentre: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What of a draft can change. */
export type UpdateInput = typeof UpdateInput.Type;

/** What to change of an order that was sent. */
export const AmendInput = Schema.Struct({
  ...changeable,
  /** What to change of the lines there are. */
  lines: Schema.optionalKey(LineChanges),
  /** Lines to add. */
  addLines: Schema.optionalKey(Lines),
  /** Why. */
  reason: Schema.optionalKey(Document.Text),
});

/** What to change of an order that was sent. */
export type AmendInput = typeof AmendInput.Type;

/** What to cancel of an order. */
export const CancelInput = Schema.Struct({
  /** How much of which lines, in their units: all that has not arrived unless given. */
  lines: Schema.optionalKey(
    Schema.Array(Schema.Struct({ lineId: LineId, quantity: Document.PositiveDecimal })).check(
      Schema.isMinLength(1),
    ),
  ),
  /** Why. */
  reason: Schema.optionalKey(Document.Text),
});

/** What to cancel of an order. */
export type CancelInput = typeof CancelInput.Type;

/** What arrived of an order. */
export const ReceiveInput = Schema.Struct({
  /** Whoever says so's own reference, such as a delivery's number. Each counts once. */
  reference: Document.Text,
  /** What of each line. */
  lines: Schema.Array(
    Schema.Struct({
      /** The order's line. */
      lineId: LineId,
      /** How much, in the line's unit or the product's base unit. */
      quantity: Document.PositiveQuantity,
      /** What was found of it: `accepted` unless given. */
      outcome: Schema.optionalKey(Outcome),
      /** Why it was held or rejected. */
      reason: Schema.optionalKey(Document.ReasonCode),
    }).check(
      Schema.makeFilter(({ outcome, reason }) => outcome !== "rejected" || reason !== undefined, {
        identifier: "ReceivedLineInput",
        title: "Received line",
        description: "What arrived of a line, with a reason when it was rejected",
        expected: "a reason for what was rejected",
      }),
    ),
  ).check(Schema.isMinLength(1)),
});

/** What arrived of an order. */
export type ReceiveInput = typeof ReceiveInput.Type;

/** What a supplier billed or credited. */
export const BillInput = Schema.Struct({
  /** Whether it is a bill or a credit note: a bill unless given. */
  kind: Schema.optionalKey(Bill.fields.kind),
  /** Finance's own reference. Each counts once. */
  reference: Document.Text,
  /** What of each line. */
  lines: Schema.Array(BilledLine).check(Schema.isMinLength(1)),
});

/** What a supplier billed or credited. */
export type BillInput = typeof BillInput.Type;

/** Which orders to find: those that meet every condition given. */
export interface PurchaseOrderQuery extends Query.Query<PurchaseOrder> {
  /** A line is bought for any of these requisitions. */
  readonly requisitionIds?: ReadonlyArray<string>;
  /** A line is bought for any of these sales orders. */
  readonly salesOrderIds?: ReadonlyArray<string>;
  /** It goes to any of these customers. */
  readonly customerIds?: ReadonlyArray<string>;
  /** It had any of these numbers in the system that it was brought in from. */
  readonly formerNumbers?: ReadonlyArray<string>;
}
