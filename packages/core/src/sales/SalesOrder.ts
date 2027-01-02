/**
 * A sales order: what was sold to whom, and how far it has come.
 *
 * An order's status is worked out from what happened to it and to its lines.
 * The first of these that holds is its status:
 *
 * | Status           | When                                                   |
 * | ---------------- | ------------------------------------------------------ |
 * | `cancelled`      | it was cancelled with nothing fulfilled                |
 * | `closed`         | it was closed                                          |
 * | `draft`          | it was not confirmed yet                               |
 * | `on-hold`        | a hold on it was not released                          |
 * | `fulfilled`      | every line is `fulfilled` or `cancelled`               |
 * | `in-fulfilment`  | a line is `in-fulfilment` or `fulfilled`               |
 * | `confirmed`      | otherwise                                              |
 *
 * And a line's:
 *
 * | Status           | When                                                   |
 * | ---------------- | ------------------------------------------------------ |
 * | `cancelled`      | none of it is left to fulfil or was fulfilled          |
 * | `fulfilled`      | all of it was shipped, or delivered if it is a service |
 * | `in-fulfilment`  | some of it was picked, shipped or delivered            |
 * | `open`           | otherwise                                              |
 *
 * See {@link statusOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Kit from "../catalogue/Kit.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Party from "../party/Party.js";
import * as Profile from "../party/Profile.js";
import type * as Query from "../Query.js";
import * as Quantity from "../Quantity.js";
import * as Rounding from "../Rounding.js";
import * as Fields from "./internal/fields.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";

/** The entity's type, as events and authorization name it. */
export const ENTITY = "SalesOrder";

/** The document type a company's number sequence for orders is defined for. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("sales.order");

/** The id of a sales order. */
export const SalesOrderId = Fields.SalesOrderId;

/** The id of a sales order. */
export type SalesOrderId = typeof SalesOrderId.Type;

/** The id of a hold. */
export const HoldId = Id.make("SalesHoldId");

/** The id of a hold. */
export type HoldId = typeof HoldId.Type;

/** The id of a milestone. */
export const MilestoneId = Id.make("SalesMilestoneId");

/** The id of a milestone. */
export type MilestoneId = typeof MilestoneId.Type;

/** The id of a request for an invoice. */
export const InvoiceRequestId = Id.make("InvoiceRequestId");

/** The id of a request for an invoice. */
export type InvoiceRequestId = typeof InvoiceRequestId.Type;

/** Where an order is in its life. The module's table says when each holds. */
export const Status = Schema.Literals([
  "draft",
  "confirmed",
  "on-hold",
  "in-fulfilment",
  "fulfilled",
  "closed",
  "cancelled",
]);

/** Where an order is in its life. */
export type Status = typeof Status.Type;

/** Where a line of an order is in its life. */
export const LineStatus = Schema.Literals(["open", "in-fulfilment", "fulfilled", "cancelled"]);

/** Where a line is in its life. */
export type LineStatus = typeof LineStatus.Type;

/** An amount of zero or more. */
const Amount = Decimal.Decimal.check(
  Schema.makeFilter((amount: BigDecimal.BigDecimal) => !BigDecimal.isNegative(amount), {
    identifier: "ProgressAmount",
    title: "Amount",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/** What is to be done for a line, and how much of it was: one for each component of a kit. */
export const Part = Schema.Struct({
  /** The variant to ship; `None` for work that is not in the catalogue. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** Its product. */
  productId: Schema.OptionFromNullOr(Product.ProductId),
  /** How much of it the whole line takes, in the product's base unit. */
  quantity: Quantity.NonNegativeQuantity,
  /** How much is set aside in stock for it now. */
  reserved: Amount,
  /** How much was picked. */
  picked: Amount,
  /** How much left for the customer. */
  shipped: Amount,
  /** How much the customer has, or how much of a service was done. */
  delivered: Amount,
  /** How much had left before the order was brought in from another system, if any. */
  carriedOver: Schema.optionalKey(Amount),
});

/** What is to be done for a line, and how much of it was. */
export type Part = typeof Part.Type;

/** A line of an order. */
export class OrderLine extends Schema.Class<OrderLine, { readonly brand: unique symbol }>(
  "@effect-biz/sales/SalesOrder/OrderLine",
)({
  ...Line.lineFields,
  /** What is to be done for it, and how much was. */
  parts: Schema.Array(Part),
  /** How much of it was cancelled, in the line's unit. */
  cancelled: Amount,
  /** How much the customer may send back and has not yet. */
  returning: Amount,
  /** How much the customer sent back. */
  returned: Amount,
  /** How much of what came back was replaced and not credited. */
  exchanged: Amount,
}) {}

/** Who did something, and when. */
const Stamp = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
});

/**
 * Why an order may not go ahead: `credit` when the customer owes too much,
 * `pricing` when a price is lower than staff may give, or `manual`.
 */
export const HoldKind = Schema.Literals(["credit", "pricing", "manual"]);

/** Why an order may not go ahead. */
export type HoldKind = typeof HoldKind.Type;

/** Something that keeps an order from being fulfilled until it is released. */
export const Hold = Schema.Struct({
  /** Its id. */
  id: HoldId,
  /** Why. */
  kind: HoldKind,
  /** Why, in words. */
  reason: Schema.OptionFromNullOr(Line.Text),
  /** Who placed it, and when. */
  placed: Stamp,
  /** Who released it, and when. */
  released: Schema.OptionFromNullOr(Stamp),
});

/** Something that keeps an order from being fulfilled until it is released. */
export type Hold = typeof Hold.Type;

/** One thing an amendment changed, as text. */
export const Change = Schema.Struct({
  /** The line; `None` for the order as a whole. */
  lineId: Schema.OptionFromNullOr(Line.LineId),
  /** What changed: a field, or `"line"` for a line that was added. */
  field: Schema.String,
  /** What it was. */
  from: Schema.OptionFromNullOr(Schema.String),
  /** What it is. */
  to: Schema.OptionFromNullOr(Schema.String),
});

/** One thing an amendment changed. */
export type Change = typeof Change.Type;

/** A change made to an order after it was confirmed. */
export const Amendment = Schema.Struct({
  /** The revision it made, from 2. */
  revision: Audit.Version,
  /** Who made it, and when. */
  made: Stamp,
  /** Why. */
  reason: Schema.OptionFromNullOr(Line.Text),
  /** What it changed. */
  changes: Schema.Array(Change),
});

/** A change made to an order after it was confirmed. */
export type Amendment = typeof Amendment.Type;

/** When an order may be invoiced, as a customer's profile says it. */
export const InvoicingPolicy = Profile.InvoicingPolicy;

/** When an order may be invoiced. */
export type InvoicingPolicy = typeof InvoicingPolicy.Type;

const milestoneFields = {
  /** What is reached. */
  name: Line.Text,
  /**
   * How much of the order it is worth, beside the weights of the others: they
   * can be percentages (`40` and `60`) or amounts (`4000` and `6000`).
   */
  weight: Line.PositiveDecimal,
};

/** A point at which a share of the order may be invoiced. */
export const Milestone = Schema.Struct({
  ...milestoneFields,
  /** Its id. */
  id: MilestoneId,
  /** When it is expected. */
  dueOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Who said it was reached, and when. */
  completed: Schema.OptionFromNullOr(Stamp),
});

/** A point at which a share of the order may be invoiced. */
export type Milestone = typeof Milestone.Type;

/** How much of a line is invoiced or credited. */
export const Charge = Schema.Struct({
  /** The line. */
  lineId: Line.LineId,
  /** How much of it, in the line's unit; zero when a milestone is invoiced. */
  quantity: Amount,
  /** What that comes to, with tax or without as the order's prices are. */
  amount: Money.Money,
});

/** How much of a line is invoiced or credited. */
export type Charge = typeof Charge.Type;

/** What sales asked to be invoiced, and what came of it. */
export const InvoiceRequest = Schema.Struct({
  /** Its id. */
  id: InvoiceRequestId,
  /** `requested`, `invoiced` once finance raised the invoice, or `withdrawn`. */
  status: Schema.Literals(["requested", "invoiced", "withdrawn"]),
  /** Who asked, and when. */
  requested: Stamp,
  /** What of each line. */
  charges: Schema.Array(Charge),
  /** What finance calls the invoice. */
  reference: Schema.OptionFromNullOr(Line.Text),
});

/** What sales asked to be invoiced. */
export type InvoiceRequest = typeof InvoiceRequest.Type;

/** What was credited of what had been invoiced. */
export const Credit = Schema.Struct({
  /** What it is known by: a return's id, or finance's name for the credit note. */
  reference: Line.Text,
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** What of each line, before any fee. */
  charges: Schema.Array(Charge),
});

/** What was credited of what had been invoiced. */
export type Credit = typeof Credit.Type;

/** How much of an order was paid, as finance says. */
export const PaymentStatus = Schema.Literals(["unpaid", "partially-paid", "paid"]);

/** How much of an order was paid. */
export type PaymentStatus = typeof PaymentStatus.Type;

/** A sales order. */
export class SalesOrder extends Schema.Class<SalesOrder, { readonly brand: unique symbol }>(
  "@effect-biz/sales/SalesOrder/SalesOrder",
)({
  ...Fields.documentFields,
  /** Its id. */
  id: SalesOrderId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** Its number in the system that it was brought in from. */
  formerNumber: Schema.OptionFromNullOr(Line.Text).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeedNone),
  ),
  /** What the customer calls it, such as their purchase order's number. */
  customerReference: Schema.OptionFromNullOr(Line.Text),
  /** When the customer wants it. */
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The warehouse it ships from, by inventory's id. */
  warehouseId: Schema.OptionFromNullOr(Line.Text),
  /** How it is to be shipped, by the host's code. */
  shippingMethod: Schema.OptionFromNullOr(Line.Text),
  /** Whether it ships only once all of it is there; else what there is ships and the rest follows. */
  shouldShipComplete: Schema.Boolean,
  /** The quotation it was. */
  quotationId: Schema.OptionFromNullOr(Quotation.QuotationId),
  /** The return it replaces goods of. */
  returnId: Schema.OptionFromNullOr(Fields.SalesReturnId),
  /** What was sold. */
  lines: Schema.Array(OrderLine),
  /** Where it is in its life: always what {@link statusOf} gives. */
  status: Status,
  /** When it was confirmed. */
  confirmed: Schema.OptionFromNullOr(Quotation.Mark),
  /** Whether the rest of the business was told to fulfil it, which a hold can keep from happening. */
  isReleased: Schema.Boolean,
  /** When the last of it was fulfilled: the last time, if more was ordered after. */
  fulfilled: Schema.OptionFromNullOr(Quotation.Mark),
  /** When it was cancelled. */
  cancelled: Schema.OptionFromNullOr(Quotation.Mark),
  /** When it was closed. */
  closed: Schema.OptionFromNullOr(Quotation.Mark),
  /** What has kept it from being fulfilled. */
  holds: Schema.Array(Hold),
  /** The changes made to it since it was confirmed. */
  amendments: Schema.Array(Amendment),
  /** When it may be invoiced. */
  invoicing: InvoicingPolicy,
  /** The points at which a share of it may be invoiced. */
  milestones: Schema.Array(Milestone),
  /** What finance was asked to invoice. */
  invoiceRequests: Schema.Array(InvoiceRequest),
  /** What was credited. */
  credits: Schema.Array(Credit),
  /** How much of it was paid, as finance says: for show. */
  paymentStatus: Schema.OptionFromNullOr(PaymentStatus),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

const whole = /* @__PURE__ */ new Rounding.RoundingPolicy({ mode: "floor", scale: 0 });
const precise = /* @__PURE__ */ new Rounding.RoundingPolicy({ mode: "floor", scale: 6 });

/** What of a line was done. */
export type Stage = "reserved" | "picked" | "shipped" | "delivered";

/** How much of a line went through a stage, in the line's unit. A kit counts once all its components did. */
export const progressOf = (
  { kind, parts, quantity }: Pick<OrderLine, "kind" | "parts" | "quantity">,
  stage: Stage,
): BigDecimal.BigDecimal => {
  const shares = Array.map(
    Array.filter(parts, (part) => !BigDecimal.isZero(part.quantity.amount)),
    (part) =>
      BigDecimal.isGreaterThanOrEqualTo(part[stage], part.quantity.amount)
        ? quantity.amount
        : Option.getOrElse(
            Decimal.divide(
              BigDecimal.multiply(part[stage], quantity.amount),
              part.quantity.amount,
              kind === "kit" ? whole : precise,
            ),
            () => Decimal.zero,
          ),
  );
  return Array.isReadonlyArrayNonEmpty(shares) ? Array.min(shares, BigDecimal.Order) : Decimal.zero;
};

/** How much of a line is fulfilled: shipped, or delivered when it is a service. */
export const fulfilledOf = (
  line: Pick<OrderLine, "kind" | "parts" | "quantity">,
): BigDecimal.BigDecimal => progressOf(line, line.kind === "service" ? "delivered" : "shipped");

/** Where a line is in its life, by the module's table. */
export const lineStatusOf = (line: Pick<OrderLine, "kind" | "parts" | "quantity">): LineStatus => {
  if (BigDecimal.isZero(line.quantity.amount)) return "cancelled";
  if (BigDecimal.equals(fulfilledOf(line), line.quantity.amount)) return "fulfilled";
  const isStarted = Array.some(line.parts, ({ picked, shipped, delivered }) =>
    Array.some([picked, shipped, delivered], BigDecimal.isPositive),
  );
  return isStarted ? "in-fulfilment" : "open";
};

/** What an order's status is worked out from. */
export interface StatusSource extends Pick<
  SalesOrder,
  "cancelled" | "closed" | "confirmed" | "holds"
> {
  /** What each line is, and what was done of it. */
  readonly lines: ReadonlyArray<Pick<OrderLine, "kind" | "parts" | "quantity">>;
}

/** Whether an order has a hold that was not released. */
export const isHeld = ({ holds }: Pick<SalesOrder, "holds">): boolean =>
  Array.some(holds, ({ released }) => Option.isNone(released));

/**
 * Where an order is in its life, by the module's table.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
 *
 * const none = Option.none();
 * const order = { cancelled: none, closed: none, confirmed: none, holds: [], lines: [] };
 * console.log(SalesOrder.statusOf(order)); // "draft"
 * ```
 */
export const statusOf = (order: StatusSource): Status => {
  if (Option.isSome(order.cancelled)) return "cancelled";
  if (Option.isSome(order.closed)) return "closed";
  if (Option.isNone(order.confirmed)) return "draft";
  if (isHeld(order)) return "on-hold";
  const statuses = Array.map(order.lines, lineStatusOf);
  if (Array.every(statuses, (status) => status === "fulfilled" || status === "cancelled")) {
    return "fulfilled";
  }
  return Array.some(statuses, (status) => status === "fulfilled" || status === "in-fulfilment")
    ? "in-fulfilment"
    : "confirmed";
};

/** What an order says of how it is fulfilled and invoiced. */
const own = {
  /** What the customer calls it. */
  customerReference: Line.Text,
  /** When the customer wants it. */
  requestedOn: CalendarDate.CalendarDate,
  /** The warehouse it ships from. */
  warehouseId: Line.Text,
  /** How it is to be shipped. */
  shippingMethod: Line.Text,
};

const terms = {
  /** Whether it ships only once all of it is there: as the customer's profile says unless given. */
  shouldShipComplete: Schema.optionalKey(Schema.Boolean),
  /** When it may be invoiced: as the customer's profile says unless given. */
  invoicing: Schema.optionalKey(InvoicingPolicy),
  /** The points at which a share of it may be invoiced, for the `milestone` policy. */
  milestones: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...milestoneFields,
        /** When it is expected. */
        dueOn: Schema.optionalKey(CalendarDate.CalendarDate),
      }),
    ).check(Schema.isMaxLength(100)),
  ),
};

/** What an accepted quotation does not say of the order it becomes. */
export const FromQuotationInput = Schema.Struct({
  ...terms,
  /** What the customer calls it. */
  customerReference: Schema.optionalKey(own.customerReference),
  /** When the customer wants it. */
  requestedOn: Schema.optionalKey(own.requestedOn),
  /** The warehouse it ships from. */
  warehouseId: Schema.optionalKey(own.warehouseId),
  /** How it is to be shipped. */
  shippingMethod: Schema.optionalKey(own.shippingMethod),
});

/** What an accepted quotation does not say of the order it becomes. */
export type FromQuotationInput = typeof FromQuotationInput.Type;

/** What a new order is given. */
export const CreateInput = Schema.Struct({
  ...Fields.createFields,
  ...FromQuotationInput.fields,
});

/** What a new order is given. */
export type CreateInput = typeof CreateInput.Type;

const changes = {
  /** What the customer calls it. */
  customerReference: Schema.optionalKey(Schema.OptionFromNullOr(own.customerReference)),
  /** When the customer wants it. */
  requestedOn: Schema.optionalKey(Schema.OptionFromNullOr(own.requestedOn)),
  /** The warehouse it ships from. */
  warehouseId: Schema.optionalKey(Schema.OptionFromNullOr(own.warehouseId)),
  /** How it is to be shipped. */
  shippingMethod: Schema.optionalKey(Schema.OptionFromNullOr(own.shippingMethod)),
  /** Whether it ships only once all of it is there. */
  shouldShipComplete: Schema.optionalKey(Schema.Boolean),
};

/** What to change of a draft: a field left out stays as it is, and `None` unsets one. */
export const UpdateInput = Schema.Struct({
  ...Fields.updateFields,
  ...changes,
  ...terms,
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** A line of an order that another system had: at the price agreed on, with how far it had come. */
export const CarriedLine = Schema.Struct({
  /** The variant sold. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is, when it is not in the catalogue. */
  description: Schema.optionalKey(Line.Text),
  /** What the company tells its figures apart by. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** A remark on it for the customer. */
  note: Schema.optionalKey(Line.Text),
  /** When the customer wants it. */
  requestedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  /** How much of it was ordered, without what was cancelled. */
  quantity: Line.PositiveQuantity,
  /** The customer's say on a kit's components. */
  selections: Schema.optionalKey(Schema.Array(Kit.Selection)),
  /** The price of one, with every discount taken off. */
  unitPrice: Line.Price,
  /** The tax category of a described line. */
  taxCategory: Schema.optionalKey(Line.Text),
  /** Whether a supplier ships it to the customer. Nobody asks the supplier to again. */
  isDropship: Schema.optionalKey(Schema.Boolean),
  /** How much of it the customer has already, in its unit, or how much of a service was done. */
  fulfilled: Schema.optionalKey(Amount),
  /** How much of it was invoiced and not credited, in its unit. */
  invoiced: Schema.optionalKey(Amount),
}).check(
  Schema.makeFilter(
    ({ variantId, description, quantity, fulfilled, invoiced }) => {
      if ((variantId === undefined) === (description === undefined)) {
        return "Give a variant or a description, and not both";
      }
      return Array.filterMap(Record.toEntries({ fulfilled, invoiced }), ([field, done]) =>
        done === undefined || BigDecimal.isLessThanOrEqualTo(done, quantity.amount)
          ? Result.failVoid
          : Result.succeed({ path: [field], issue: "That is more than was ordered" }),
      );
    },
    {
      identifier: "CarriedLine",
      title: "Carried line",
      description: "A variant or a described thing, of which no more was done than was ordered",
      expected: "a variant or a described thing, of which no more was done than was ordered",
    },
  ),
);

/** A line of an order that another system had. */
export type CarriedLine = typeof CarriedLine.Type;

/**
 * An order that another system had, and that is still to be finished here.
 * It is confirmed already: what was fulfilled and invoiced of each line was
 * so there, and only the rest is still to do.
 */
export const CarryOverInput = Schema.Struct({
  ...Struct.omit(Fields.createFields, ["discount", "lines"]),
  ...Struct.omit(FromQuotationInput.fields, ["milestones"]),
  /** Its number there. */
  formerNumber: Line.Text,
  /** The day it was ordered. */
  orderedOn: CalendarDate.CalendarDate,
  /** What was sold. */
  lines: Schema.Array(CarriedLine).check(Schema.isMinLength(1), Schema.isMaxLength(Line.maxLines)),
});

/** An order that another system had. */
export type CarryOverInput = typeof CarryOverInput.Type;

/** What to change of a confirmed order. */
export const AmendInput = Schema.Struct({
  ...changes,
  /** Why. */
  reason: Schema.optionalKey(Line.Text),
  /** What to change of its lines. A price that stays is not asked for again. */
  lines: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...Line.LineUpdate.fields,
        /** The line. */
        lineId: Line.LineId,
      }),
    ).check(
      Schema.makeFilter(
        (lines: ReadonlyArray<{ readonly lineId: string }>) =>
          Array.dedupe(Array.map(lines, ({ lineId }) => lineId)).length === lines.length,
        {
          identifier: "LineChanges",
          title: "Changes to lines",
          description: "At most one change for each line",
          expected: "at most one change for each line",
        },
      ),
    ),
  ),
  /** What to add, at today's prices. */
  add: Schema.optionalKey(Schema.Array(Line.LineInput)),
});

/** What to change of a confirmed order. */
export type AmendInput = typeof AmendInput.Type;

/** How much of a line to cancel, or to say was delivered. */
export const LineQuantity = Schema.Struct({
  /** The line. */
  lineId: Line.LineId,
  /** How much of it, in its unit. */
  quantity: Line.PositiveDecimal,
});

/** How much of a line to cancel, or to say was delivered. */
export type LineQuantity = typeof LineQuantity.Type;

/** What to cancel of a confirmed order. */
export const CancelInput = Schema.Struct({
  /** What to cancel; everything not shipped or delivered unless given. */
  lines: Schema.optionalKey(Schema.Array(LineQuantity).check(Schema.isMinLength(1))),
  /** Why. */
  reason: Schema.optionalKey(Line.Text),
});

/** What to cancel of a confirmed order. */
export type CancelInput = typeof CancelInput.Type;

/** Something inventory, or whoever ships it, did for a line. */
export const Movement = Schema.Struct({
  /**
   * What was done. `reserved` sets stock aside and `released` gives it back;
   * the others count up.
   */
  kind: Schema.Literals(["reserved", "released", "picked", "shipped", "delivered"]),
  /** The line. */
  lineId: Line.LineId,
  /** What was moved: needed only of a kit, for which of its components. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** How much more, in the product's base unit. */
  quantity: Line.PositiveDecimal,
});

/** Something inventory, or whoever ships it, did for a line. */
export type Movement = typeof Movement.Type;

/** Which orders to find: those that meet every condition given. */
export interface SalesOrderQuery extends Query.Query<SalesOrder> {
  /** Any of these is the customer, the contact, or who pays or receives it. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Any of these sells it. */
  readonly salesRepIds?: ReadonlyArray<Party.PartyId>;
  /** It came of any of these opportunities. */
  readonly opportunityIds?: ReadonlyArray<string>;
  /** It was any of these quotations. */
  readonly quotationIds?: ReadonlyArray<Quotation.QuotationId>;
  /** It had any of these numbers in the system that it was brought in from. */
  readonly formerNumbers?: ReadonlyArray<string>;
}
