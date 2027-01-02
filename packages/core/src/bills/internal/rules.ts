/** What the commands on a bill decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import * as Currency from "../../Currency.js";
import * as Money from "../../Money.js";
import * as Rounding from "../../Rounding.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import type * as MatchData from "../../purchasing/MatchData.js";
import { netPriceOf } from "../../purchasing/ProviderInternal.js";
import type * as ApprovalRequest from "../../workflow/ApprovalRequest.js";
import * as Bill from "../Bill.js";
import * as BillEvent from "../BillEvent.js";

const violation = (code: string, reason: string, details: Readonly<Record<string, string>>) =>
  new BizError.BusinessRuleViolation({
    code: `bills.${code}`,
    reason,
    details: Option.some(details),
  });

/** What of a bill its lines depend on. */
export type Header = Pick<Bill.Bill, "companyId" | "supplierId" | "currency">;

/** The statuses of an order that a supplier has had. */
const billable: ReadonlyArray<MatchData.MatchData["status"]> = [
  "sent",
  "partially-received",
  "received",
  "closed",
];

/** The line of an order that a bill of its supplier's may charge for. */
const orderedLine = (
  { companyId, supplierId, currency }: Header,
  { orderId, lineId }: Bill.OrderLink,
  orders: ReadonlyArray<MatchData.MatchData>,
): Result.Result<MatchData.MatchLine, BizError.NotFound | BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const order = yield* Result.fromOption(
      Array.findFirst(orders, (each) => each.orderId === orderId && each.companyId === companyId),
      () => new BizError.NotFound({ entity: "PurchaseOrder", id: orderId }),
    );
    if (order.supplierId !== supplierId) {
      return yield* Result.fail(
        violation("other-supplier", "The order is another supplier's", { orderId }),
      );
    }
    if (order.currency !== currency) {
      return yield* Result.fail(
        violation("other-currency", `The order is in ${order.currency}`, {
          orderId,
          currency: order.currency,
        }),
      );
    }
    if (!Array.contains(billable, order.status)) {
      return yield* Result.fail(
        violation("order-not-sent", "The supplier does not have the order", {
          orderId,
          status: order.status,
        }),
      );
    }
    return yield* Result.fromOption(
      Array.findFirst(order.lines, (each) => each.lineId === lineId),
      () => new BizError.NotFound({ entity: "PurchaseOrderLine", id: lineId }),
    );
  });

/** What an order's line says of one that charges for it. */
const agreedOf = (
  part: Bill.Part,
  { unitPrice, discount, freight }: MatchData.MatchLine,
): {
  readonly unitPrice: Option.Option<Money.Money>;
  readonly discount: Bill.BillLine["discount"];
} =>
  part === "goods"
    ? { unitPrice: Option.some(unitPrice), discount }
    : { unitPrice: freight, discount: Option.none() };

/** A line of a bill, with what it leaves out from the order it names. */
export const lineOf = (
  header: Header,
  id: Bill.LineId,
  input: Bill.LineInput,
  orders: ReadonlyArray<MatchData.MatchData>,
  mode: Rounding.RoundingMode,
): Result.Result<
  Bill.BillLine,
  BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError
> =>
  Result.gen(function* () {
    const order = Option.fromUndefinedOr(input.order);
    const ordered = Option.isSome(order)
      ? Option.some(yield* orderedLine(header, order.value, orders))
      : Option.none();
    const agreed = Option.zipWith(order, ordered, ({ part }, line) => agreedOf(part, line));
    if (
      Option.exists(order, ({ part }) => part === "goods") &&
      Option.exists(ordered, (line) => line.ordered.unit !== input.quantity.unit)
    ) {
      return yield* Result.fail(
        BizError.invalid(["quantity", "unit"], "The order counts it in another unit"),
      );
    }
    const unitPrice = yield* Result.fromOption(
      Option.orElse(Option.fromUndefinedOr(input.unitPrice), () =>
        Option.flatMap(agreed, (each) => each.unitPrice),
      ),
      () => BizError.invalid(["unitPrice"], "The order says no price for it"),
    );
    const discount = Option.orElse(Option.fromUndefinedOr(input.discount), () =>
      input.unitPrice === undefined
        ? Option.flatMap(agreed, (each) => each.discount)
        : Option.none(),
    );
    const { currency } = header;
    const amount =
      input.amount ??
      Money.round(
        Money.multiply(netPriceOf({ unitPrice, discount }), input.quantity.amount),
        new Rounding.RoundingPolicy({ mode, scale: Currency.minorUnits(currency) }),
      );
    if (unitPrice.currency !== currency || amount.currency !== currency) {
      return yield* Result.fail(BizError.invalid(["currency"], `The bill is in ${currency}`));
    }
    yield* Money.toMinorUnits(amount);
    const description = yield* Result.fromOption(
      Option.orElse(Option.fromUndefinedOr(input.description), () =>
        Option.map(ordered, (line) => line.description),
      ),
      () => BizError.invalid(["description"], "Say what it is"),
    );

    return new Bill.BillLine({
      id,
      order,
      variantId: Option.flatMap(ordered, (line) => line.variantId),
      description,
      quantity: input.quantity,
      unitPrice,
      discount,
      amount,
      taxCategory: Option.orElse(Option.fromUndefinedOr(input.taxCategory), () =>
        Option.flatMap(ordered, (line) => line.taxCategory),
      ),
      taxCodeId: Option.fromUndefinedOr(input.taxCodeId),
      accountCategory: Option.fromUndefinedOr(input.accountCategory),
    });
  });

/** Fields of a bill with its status worked out of the others. */
export const derived = (
  fields: Omit<ConstructorParameters<typeof Bill.Bill>[0], "status">,
): Bill.Bill => new Bill.Bill({ ...fields, status: Bill.statusOf(fields) });

/** A bill after a change, with what happened. */
export const decided = (
  bill: Bill.Bill,
  changes: Partial<Bill.Bill>,
  eventOf: (next: Bill.Bill) => Happened,
): Decided<Bill.Bill> => {
  const next = derived({ ...fieldsOf(bill), ...changes });
  return { next, events: [eventOf(next)] };
};

/** A draft after a change to it, or a bill that is one again. */
export const updated = (bill: Bill.Bill, changes: Partial<Bill.Bill>): Decided<Bill.Bill> =>
  decided(bill, changes, (next) => happened(BillEvent.Updated, BillEvent.payloadOf(next)));

/** A bill that was approved. */
export const approved = (
  bill: Bill.Bill,
  changes: Partial<Bill.Bill>,
  stamp: Audit.Stamp,
): Decided<Bill.Bill> =>
  decided(
    bill,
    {
      ...changes,
      submission: Option.none(),
      rejected: Option.none(),
      approved: Option.some({ ...stamp, reason: Option.none() }),
    },
    (next) => happened(BillEvent.Approved, BillEvent.chargedOf(next)),
  );

/** A bill that counts for nothing any more. */
export const voided = (
  bill: Bill.Bill,
  reason: Option.Option<string>,
  stamp: Audit.Stamp,
): Decided<Bill.Bill> =>
  decided(bill, { submission: Option.none(), voided: Option.some({ ...stamp, reason }) }, (next) =>
    happened(BillEvent.Voided, {
      ...BillEvent.chargedOf(next),
      wasApproved: Option.isSome(bill.approved),
    }),
  );

/** How an approval ended. */
export interface Verdict {
  readonly requestId: ApprovalRequest.RequestId;
  readonly outcome: "approved" | "rejected" | "withdrawn";
}

/** A bill once an approval ended, if it waits for that one. */
export const settled = (
  bill: Bill.Bill,
  { requestId, outcome }: Verdict,
  stamp: Audit.Stamp,
): Decided<Bill.Bill> => {
  if (!Option.exists(bill.submission, (each) => each.requestId === requestId)) {
    return { next: bill, events: [] };
  }
  const submission = Option.none();
  return Match.value(outcome).pipe(
    Match.when("approved", () => approved(bill, {}, stamp)),
    Match.when("rejected", () =>
      decided(
        bill,
        { submission, rejected: Option.some({ ...stamp, reason: Option.none() }) },
        (next) => happened(BillEvent.Rejected, BillEvent.payloadOf(next)),
      ),
    ),
    Match.when("withdrawn", () => updated(bill, { submission })),
    Match.exhaustive,
  );
};
