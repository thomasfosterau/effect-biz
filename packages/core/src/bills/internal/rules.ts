/** What the commands on a bill decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as DimensionSet from "../../DimensionSet.js";
import * as Money from "../../Money.js";
import * as Rounding from "../../Rounding.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import type * as MatchData from "../../purchasing/MatchData.js";
import { netPriceOf } from "../../purchasing/ProviderInternal.js";
import type * as ApprovalRequest from "../../workflow/ApprovalRequest.js";
import * as Bill from "../Bill.js";
import * as BillEvent from "../BillEvent.js";
import * as Matching from "../Matching.js";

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

/** What went back on the return that a credit note is for, if it is for one. */
export const returnedOf = (
  { kind, returnId }: Pick<Bill.Bill, "kind" | "returnId">,
  orders: ReadonlyArray<MatchData.MatchData>,
): Result.Result<
  Option.Option<MatchData.ReturnedOf>,
  BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError
> =>
  Result.gen(function* () {
    if (Option.isNone(returnId)) return Option.none();
    if (kind !== "credit") {
      return yield* Result.fail(
        BizError.invalid(["returnId"], "Only a credit note is for a return"),
      );
    }
    const { value: id } = returnId;
    const found = yield* Result.fromOption(
      Array.findFirst(
        Array.flatMap(orders, ({ returns }) => returns),
        (each) => each.returnId === id,
      ),
      () => new BizError.NotFound({ entity: "PurchaseReturn", id }),
    );

    return found.resolution === "credit"
      ? Option.some(found)
      : yield* Result.fail(
          violation("return-replaced", "The supplier replaces what went back", { returnId: id }),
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
      dimensions:
        input.dimensions ??
        Option.match(ordered, {
          onNone: () => DimensionSet.empty,
          onSome: (line) => line.dimensions,
        }),
    });
  });

/** The orders that lines are for, each once. */
export const orderIdsOf = (lines: Bill.Bill["lines"]): ReadonlyArray<Bill.OrderLink["orderId"]> =>
  Array.dedupe(
    Array.flatMap(lines, ({ order }) =>
      Option.toArray(Option.map(order, ({ orderId }) => orderId)),
    ),
  );

/** What approved bills have of a line of an order, less what credit notes take off. */
export interface Tallied {
  /** The order's line. */
  readonly lineId: MatchData.MatchLine["lineId"];
  /** How much of its goods. */
  readonly quantity: BigDecimal.BigDecimal;
  /** What they have for bringing it, before tax. */
  readonly freight: BigDecimal.BigDecimal;
}

/** What approved bills have of an order, once a bill of it counts, or no longer does. */
export const tallied = (
  before: ReadonlyArray<Tallied>,
  bill: Bill.Bill,
  orderId: Bill.OrderLink["orderId"],
  change: "counts" | "no-longer-counts",
): ReadonlyArray<Tallied> => {
  const sign = BigDecimal.make((bill.kind === "bill") === (change === "counts") ? 1n : -1n, 0);
  const added = Array.filterMap(
    BillEvent.chargedOf(bill).ordered,
    ({ orderId: of, lineId, part, quantity, net }) =>
      of === orderId
        ? Result.succeed({
            lineId,
            quantity: part === "goods" ? BigDecimal.multiply(quantity.amount, sign) : Decimal.zero,
            freight: part === "freight" ? BigDecimal.multiply(net.amount, sign) : Decimal.zero,
          })
        : Result.failVoid,
  );
  return Array.reduce(added, before, (lines, line) =>
    Array.some(lines, ({ lineId }) => lineId === line.lineId)
      ? Array.map(lines, (each) =>
          each.lineId === line.lineId
            ? {
                lineId: each.lineId,
                quantity: BigDecimal.sum(each.quantity, line.quantity),
                freight: BigDecimal.sum(each.freight, line.freight),
              }
            : each,
        )
      : [...lines, line],
  );
};

/** Whether a bill counts: it was approved, and not voided since. */
export const isCounted = ({ status }: Bill.Bill): boolean => status === "approved";

/** What each line of a bill is for, and comes to before tax. */
const beforeTax = ({ lines, tax }: Pick<Bill.Bill, "lines" | "tax">) =>
  Array.map(lines, ({ id, order, quantity, amount }) => ({
    order,
    quantity: quantity.amount,
    net: Option.match(
      Array.findFirst(tax.lines, (taxed) => taxed.id === id),
      { onNone: () => amount.amount, onSome: ({ net }) => net.amount },
    ),
  }));

/** A company's tolerances with their amount in a bill's own currency. */
const inCurrencyOf = (
  { base }: Pick<Bill.Bill, "base">,
  tolerances: Matching.Tolerances,
): Matching.Tolerances => ({
  ...tolerances,
  amount: Option.getOrElse(
    Decimal.divide(
      tolerances.amount,
      base.rate.rate.value,
      new Rounding.RoundingPolicy({ mode: "to-zero", scale: 6 }),
    ),
    () => Decimal.zero,
  ),
});

/** What of a bill is further off from its orders than the company lets through. */
export const mismatchesOf = (
  bill: Pick<Bill.Bill, "lines" | "tax" | "base">,
  orders: ReadonlyArray<MatchData.MatchData>,
  before: ReadonlyArray<Tallied>,
  tolerances: Matching.Tolerances,
): ReadonlyArray<Matching.Mismatch> =>
  Matching.match(
    beforeTax(bill),
    Array.flatMap(orders, ({ lines }) =>
      Array.map(lines, ({ lineId, received, returned, netPrice, freight, billed }) => {
        const ours = Array.findFirst(before, (each) => each.lineId === lineId);
        const of = (amount: (line: Tallied) => BigDecimal.BigDecimal) =>
          Option.match(ours, { onNone: () => Decimal.zero, onSome: amount });
        return {
          lineId,
          received: BigDecimal.subtract(received, returned),
          netPrice,
          freight,
          // The order hears of a bill a little after it is approved.
          billed: BigDecimal.max(
            billed,
            of((line) => line.quantity),
          ),
          freightBilled: of((line) => line.freight),
        };
      }),
    ),
    inCurrencyOf(bill, tolerances),
  );

/** What of a credit note is further off from its return than the company lets through. */
export const creditMismatchesOf = (
  credit: Pick<Bill.Bill, "lines" | "tax" | "base">,
  { lines: back }: MatchData.ReturnedOf,
  orders: ReadonlyArray<MatchData.MatchData>,
  before: ReadonlyArray<Pick<Bill.Bill, "lines">>,
  tolerances: Matching.Tolerances,
): ReadonlyArray<Matching.Mismatch> => {
  const credited = Array.flatMap(before, ({ lines }) => lines);
  return Matching.matchCredit(
    beforeTax(credit),
    Array.flatMap(orders, ({ lines }) =>
      Array.flatMap(lines, ({ lineId, netPrice }) =>
        Array.map(
          Array.filter(back, (each) => each.lineId === lineId),
          ({ returned }) => ({
            lineId,
            netPrice,
            returned,
            credited: BigDecimal.sumAll(
              Array.flatMap(credited, ({ order, quantity }) =>
                Option.exists(order, (link) => link.lineId === lineId && link.part === "goods")
                  ? [quantity.amount]
                  : [],
              ),
            ),
          }),
        ),
      ),
    ),
    inCurrencyOf(credit, tolerances),
  );
};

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
  decided(bill, { mismatches: Option.none(), ...changes }, (next) =>
    happened(BillEvent.Updated, BillEvent.payloadOf(next)),
  );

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
  decided(
    bill,
    {
      submission: Option.none(),
      disputed: Option.none(),
      voided: Option.some({ ...stamp, reason }),
    },
    (next) =>
      happened(BillEvent.Voided, {
        ...BillEvent.chargedOf(next),
        wasApproved: Option.isSome(bill.approved),
      }),
  );

/** A bill that the company disputes. */
export const disputed = (bill: Bill.Bill, reason: string, stamp: Audit.Stamp): Decided<Bill.Bill> =>
  decided(bill, { disputed: Option.some({ ...stamp, reason: Option.some(reason) }) }, (next) =>
    happened(BillEvent.Disputed, BillEvent.payloadOf(next)),
  );

/** A bill that the company no longer disputes. */
export const undisputed = (bill: Bill.Bill): Decided<Bill.Bill> =>
  decided(bill, { disputed: Option.none() }, (next) =>
    happened(BillEvent.DisputeEnded, BillEvent.payloadOf(next)),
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
