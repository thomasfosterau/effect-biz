/**
 * What requisitions, requests for quotation and purchase orders have in
 * common: where goods go, who decided what, and the links between them.
 *
 * See {@link Destination} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as ApprovalRequest from "../workflow/ApprovalRequest.js";

/** The most lines a document may have. */
export const maxLines = 500;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** An amount of zero or more. */
export const Price = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "Price",
    title: "Price",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/** A decimal greater than zero. */
export const PositiveDecimal = Decimal.Decimal.check(
  Schema.makeFilter((amount: BigDecimal.BigDecimal) => BigDecimal.isPositive(amount), {
    identifier: "PositiveDecimal",
    title: "Positive decimal",
    description: "A decimal greater than zero",
    expected: "a decimal greater than zero",
  }),
);

/** A decimal of zero or more. */
export const Amount = Decimal.Decimal.check(
  Schema.makeFilter((amount: BigDecimal.BigDecimal) => !BigDecimal.isNegative(amount), {
    identifier: "PurchasedAmount",
    title: "Amount",
    description: "A decimal of zero or more",
    expected: "a decimal of zero or more",
  }),
);

/** A quantity greater than zero. */
export const PositiveQuantity = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
    identifier: "PurchasedQuantity",
    title: "Purchased quantity",
    description: "A quantity greater than zero",
    expected: "a quantity greater than zero",
  }),
);

/** How many days a supplier takes. */
export const Days = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3650 }));

/** How many days a supplier takes. */
export type Days = typeof Days.Type;

/** Why something was held, rejected or sent back: a code of the host's own, such as `damaged`. */
export const ReasonCode = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  Schema.isMaxLength(50),
).annotate({
  identifier: "RejectionReason",
  title: "Reason",
  description: "Why something was held, rejected or sent back: a code in lower case, with hyphens",
  examples: ["damaged", "wrong-item"],
});

/** Why something was held, rejected or sent back. */
export type ReasonCode = typeof ReasonCode.Type;

/** When something was done, by whom, and why. */
export const Mark = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
  /** Why, where they said. */
  reason: Schema.OptionFromNullOr(Text),
});

/** When something was done, by whom, and why. */
export type Mark = typeof Mark.Type;

/** An approval that is waited for. */
export const Submission = Schema.Struct({
  /** The request of the workflow module. */
  requestId: ApprovalRequest.RequestId,
  /** When it was asked for. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who asked. */
  by: Schema.String,
});

/** An approval that is waited for. */
export type Submission = typeof Submission.Type;

/**
 * Where goods go: a warehouse, a project, or straight to a customer.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
 *
 * const isDestination = Schema.is(Document.Destination);
 * console.log(isDestination({ _tag: "Warehouse", warehouseId: "sydney", locationId: "dock-2" })); // true
 * console.log(isDestination({ _tag: "Warehouse" })); // false
 * ```
 */
export const Destination = Schema.Union([
  Schema.TaggedStruct("Warehouse", {
    /** Inventory's id of it. */
    warehouseId: Text,
    /** The place in it, when that matters. */
    locationId: Schema.optionalKey(Text),
  }),
  Schema.TaggedStruct("Project", {
    /** The project's id. */
    projectId: Text,
  }),
  Schema.TaggedStruct("Customer", {
    /** Who receives it, at their shipping address. */
    partyId: Party.PartyId,
  }),
]);

/** Where goods go. */
export type Destination = typeof Destination.Type;

/** The customer that goods go straight to, if they do. */
export const receiverOf = (to: Option.Option<Destination>): Option.Option<Party.PartyId> =>
  Option.flatMap(to, (each) =>
    Match.value(each).pipe(
      Match.tag("Customer", ({ partyId }) => Option.some(partyId)),
      Match.orElse(() => Option.none()),
    ),
  );

/** The line of a sales order that something is bought for. Purchasing names it and never reads it. */
export const SalesLink = Schema.Struct({
  /** The sales order. */
  orderId: Id.make("SalesOrderId"),
  /** Its line. */
  lineId: Id.make("SalesLineId"),
});

/** The line of a sales order that something is bought for. */
export type SalesLink = typeof SalesLink.Type;

/** A requisition's id. */
export const PurchaseRequisitionId = Id.make("PurchaseRequisitionId");

/** The id of a line of a requisition. */
export const RequisitionLineId = Id.make("RequisitionLineId");

/** A purchase order's id. */
export const PurchaseOrderId = Id.make("PurchaseOrderId");

/** A request for quotation's id. */
export const RequestForQuotationId = Id.make("RequestForQuotationId");

/** What a supplier is to do about goods that go back: take them off what is owed, or send the same again. */
export const Resolution = Schema.Literals(["credit", "replacement"]);

/** What a supplier is to do about goods that go back. */
export type Resolution = typeof Resolution.Type;

/** A return's id. */
export const PurchaseReturnId = Id.make("PurchaseReturnId");

/** The line of a requisition that something is bought for. */
export const RequisitionLink = Schema.Struct({
  /** The requisition. */
  requisitionId: PurchaseRequisitionId,
  /** Its line. */
  lineId: RequisitionLineId,
});

/** The line of a requisition that something is bought for. */
export type RequisitionLink = typeof RequisitionLink.Type;

/** What a document is for, for its approval policy and the reports. */
export const chargedFields = {
  /** The department it is for. */
  department: Schema.OptionFromNullOr(Text),
  /** The cost centre it is charged to. */
  costCentre: Schema.OptionFromNullOr(Text),
};
