/** What the commands on an order decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as DimensionSet from "../../DimensionSet.js";
import type * as DomainEvent from "../../DomainEvent.js";
import * as Money from "../../Money.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import * as Currency from "../../Currency.js";
import type * as Document from "../Document.js";
import * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseOrderEvent from "../PurchaseOrderEvent.js";
import { atLeastZero, fine, lineTotal, netPriceOf, totalOf } from "./amounts.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import { violation } from "./service.js";

type Order = PurchaseOrder.PurchaseOrder;
type Line = PurchaseOrder.OrderLine;
type Refusal = BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError;

const { isGreaterThan, isLessThan, subtract, sum } = BigDecimal;

/** A line to draft: as a command gives it, or as another document asks for it. */
export type Wanted = PurchaseOrder.LineInput & {
  /** What one costs when the supplier's terms don't say. */
  readonly fallbackPrice?: Money.Money;
  /** The requisition's line it is for. */
  readonly requisition?: Document.RequisitionLink;
};

/** The statuses of an order that a supplier has and is not over. */
export const active = ["sent", "partially-received", "received"] as const;

const refused = (...args: Parameters<typeof violation>) => Result.fail(violation(...args));

/** The line of an order with this id. */
export const lineOf = (
  lines: ReadonlyArray<Line>,
  id: PurchaseOrder.LineId,
): Result.Result<Line, BizError.NotFound> =>
  Result.fromOption(
    Array.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "PurchaseOrderLine", id }),
  );

/**
 * What some quantities come to in a line's own unit. Those in the base unit
 * are added up before they are divided, so that every piece of a box is a box.
 */
const inUnitOf = (
  { quantity: { unit }, contents }: Pick<Line, "quantity" | "contents">,
  quantities: ReadonlyArray<Quantity.Quantity>,
): BigDecimal.BigDecimal => {
  const [own, others] = Array.partition(quantities, (each) =>
    each.unit === unit ? Result.succeed(each.amount) : Result.fail(each.amount),
  );
  return sum(
    BigDecimal.sumAll(own),
    Option.getOrElse(
      Option.flatMap(contents, ({ amount }) =>
        Decimal.divide(BigDecimal.sumAll(others), amount, fine(12)),
      ),
      () => Decimal.zero,
    ),
  );
};

/** Refuses a quantity in neither the line's unit nor the product's base unit. */
const checkUnit = (
  { id, quantity, contents }: Line,
  { unit }: Quantity.Quantity,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  unit === quantity.unit || Option.exists(contents, (each) => each.unit === unit)
    ? Result.void
    : refused("unit-mismatch", `The line is not counted in ${unit}`, { lineId: id, unit });

const isInspected = (kind: PurchaseOrder.ReceiptKind) => kind === "inspected";

/** A line with what its order's receipts and bills say of it. */
const tallied = (line: Line, { receipts, bills }: Pick<Order, "receipts" | "bills">): Line => {
  const arrived = (
    outcome: PurchaseOrder.Outcome,
    isOf: (kind: PurchaseOrder.ReceiptKind) => boolean = () => true,
  ) =>
    inUnitOf(
      line,
      Array.flatMap(receipts, (receipt) =>
        isOf(receipt.kind)
          ? Array.map(
              Array.filter(
                receipt.lines,
                (each) => each.lineId === line.id && each.outcome === outcome,
              ),
              ({ quantity }) => quantity,
            )
          : [],
      ),
    );
  const [received, rejected] = [arrived("accepted"), arrived("rejected")];
  const inspected = sum(arrived("accepted", isInspected), arrived("rejected", isInspected));
  const billsOf = (kind: PurchaseOrder.Bill["kind"]) =>
    Array.flatMap(bills, (bill) =>
      bill.kind === kind ? Array.filter(bill.lines, ({ lineId }) => lineId === line.id) : [],
    );
  const billedOf = (kind: PurchaseOrder.Bill["kind"]) => ({
    quantity: inUnitOf(
      line,
      Array.map(billsOf(kind), ({ quantity }) => quantity),
    ),
    amount: BigDecimal.sumAll(Array.map(billsOf(kind), ({ amount }) => amount.amount)),
  });
  const [bill, credit] = [billedOf("bill"), billedOf("credit")];
  return new PurchaseOrder.OrderLine({
    ...fieldsOf(line),
    received,
    rejected,
    held: atLeastZero(subtract(arrived("held"), inspected)),
    billed: subtract(bill.quantity, credit.quantity),
    billedAmount: Money.make(subtract(bill.amount, credit.amount), line.billedAmount.currency),
  });
};

/** What the lines of an order come to. */
const totalsOf = ({ currency, lines }: Pick<Order, "currency" | "lines">): PurchaseOrder.Totals => {
  const total = totalOf(
    currency,
    Array.map(lines, (line) => line.total),
  );
  const freight = totalOf(
    currency,
    Array.flatMap(lines, (line) => Option.toArray(line.freight)),
  );
  return {
    subtotal: Money.make(subtract(total.amount, freight.amount), currency),
    freight,
    total,
  };
};

/** Fields of an order with whatever follows from the others worked out. */
export const derived = (
  fields: Omit<
    ConstructorParameters<typeof PurchaseOrder.PurchaseOrder>[0],
    "status" | "totals" | "hasUnbilled" | "paymentStatus"
  >,
): Order => {
  const lines = Array.map(fields.lines, (line) => tallied(line, fields));
  const next = { ...fields, lines };
  return new PurchaseOrder.PurchaseOrder({
    ...next,
    totals: totalsOf(next),
    status: PurchaseOrder.statusOf(next),
    paymentStatus: PurchaseOrder.paymentStatusOf(next),
    hasUnbilled: Array.some(lines, ({ received, billed }) => isGreaterThan(received, billed)),
  });
};

/** An order with changes to it, and whatever follows from them. */
export const settled = (order: Order, changes: Partial<Order>): Order =>
  derived({ ...fieldsOf(order), ...changes });

/** An order after a change, with what happened. */
export const decided = (
  order: Order,
  changes: Partial<Order>,
  eventsOf: (next: Order) => ReadonlyArray<Happened>,
): Decided<Order> => {
  const next = settled(order, changes);
  return { next, events: eventsOf(next) };
};

/** An order after a change that an event only names. */
export const named = (
  order: Order,
  changes: Partial<Order>,
  event: DomainEvent.DomainEvent<string, ReturnType<typeof PurchaseOrderEvent.payloadOf>, unknown>,
): Decided<Order> =>
  decided(order, changes, (next) => [happened(event, PurchaseOrderEvent.payloadOf(next))]);

/** How much of a line was done in another system, in the line's unit. */
export type CarriedLine = PurchaseOrder.CarriedOver;

/** What another system received of an order, as a receipt of each kind there is. */
const receivedBefore = (
  lines: ReadonlyArray<Line>,
  done: ReadonlyArray<CarriedLine>,
  stamp: Audit.Stamp,
): ReadonlyArray<PurchaseOrder.Receipt> =>
  Array.filter(
    Array.map(["arrived", "shipped"] as const, (kind) => ({
      kind,
      reference: PurchaseOrder.carriedOverReference,
      ...stamp,
      lines: Array.getSomes(
        Array.zipWith(lines, done, (line, { received: amount }) =>
          (line.kind === "dropship") === (kind === "shipped") && BigDecimal.isPositive(amount)
            ? Option.some({
                lineId: line.id,
                quantity: new Quantity.Quantity({ amount, unit: line.quantity.unit }),
                outcome: "accepted" as const,
                reason: Option.none(),
              })
            : Option.none(),
        ),
      ),
    })),
    (receipt) => Array.isReadonlyArrayNonEmpty(receipt.lines),
  );

/** What another system had bills for, as one; none when nothing was billed. */
const billedBefore = (
  lines: ReadonlyArray<Line>,
  done: ReadonlyArray<CarriedLine>,
  { at }: Audit.Stamp,
  mode: Rounding.RoundingMode,
): ReadonlyArray<PurchaseOrder.Bill> => {
  const charged = Array.getSomes(
    Array.zipWith(lines, done, (line, { billed: amount }) =>
      Option.map(Option.liftPredicate(amount, BigDecimal.isPositive), () => ({
        lineId: line.id,
        quantity: new Quantity.Quantity({ amount, unit: line.quantity.unit }),
        amount: Money.round(
          Money.multiply(netPriceOf(line), amount),
          new Rounding.RoundingPolicy({
            mode,
            scale: Currency.minorUnits(line.unitPrice.currency),
          }),
        ),
      })),
    ),
  );
  return Array.isReadonlyArrayNonEmpty(charged)
    ? [{ kind: "bill", reference: PurchaseOrder.carriedOverReference, at, lines: charged }]
    : [];
};

/** What an order that is brought in is made with. */
export interface Carried {
  /** Who brings it in, and when. */
  readonly stamp: Audit.Stamp;
  /** When it was agreed on with the supplier, which it is dated by here too. */
  readonly agreedAt: DateTime.Utc;
  readonly mode: Rounding.RoundingMode;
}

/** A draft as an order that another system had: sent, with what was done of each line. */
export const carriedOver = (
  order: Order,
  done: ReadonlyArray<CarriedLine>,
  { stamp, agreedAt, mode }: Carried,
): Decided<Order> =>
  decided(
    order,
    {
      approved: Option.some({ ...stamp, at: agreedAt, total: order.totals.total }),
      sent: Option.some({ ...stamp, at: agreedAt, reason: Option.none() }),
      receipts: receivedBefore(order.lines, done, stamp),
      bills: billedBefore(order.lines, done, stamp, mode),
    },
    (next) => [happened(PurchaseOrderEvent.CarriedOver, PurchaseOrderEvent.expectedOf(next))],
  );

/** A line with changes to it, at its new price. */
export const changedLine = (
  line: Line,
  { quantity, ...rest }: PurchaseOrder.LineUpdate,
  mode: Rounding.RoundingMode,
): Line => {
  const next = {
    ...fieldsOf(line),
    ...rest,
    quantity:
      quantity === undefined
        ? line.quantity
        : new Quantity.Quantity({ ...fieldsOf(line.quantity), amount: quantity }),
  };
  return new PurchaseOrder.OrderLine({ ...next, total: lineTotal(next, mode) });
};

/** Refuses a price in another currency than the order's. */
export const checkCurrency = (
  { currency }: Pick<Order, "currency">,
  prices: ReadonlyArray<PurchaseOrder.LineUpdate["unitPrice"]>,
): Result.Result<void, BizError.ValidationError> =>
  Array.every(prices, (price) => price === undefined || price.currency === currency)
    ? Result.void
    : Result.fail(BizError.invalid(["currency"], `The order is in ${currency}`));

/** The prices that a change to a line gives. */
export const pricesIn = ({ unitPrice, freight }: PurchaseOrder.LineUpdate) => [
  unitPrice,
  freight === undefined ? undefined : Option.getOrUndefined(freight),
];

const textOf = ({ quantity }: Pick<Line, "quantity">) =>
  `${BigDecimal.format(quantity.amount)} ${quantity.unit}`;

const priceOf = ({ amount }: PurchaseOrder.OrderLine["unitPrice"]) => BigDecimal.format(amount);

/** What of a line an amendment records. */
const lineFacts = (line: Line) => ({
  quantity: Option.some(textOf(line)),
  unitPrice: Option.some(priceOf(line.unitPrice)),
  discount: Option.map(line.discount, ({ value }) => BigDecimal.format(value)),
  freight: Option.map(line.freight, priceOf),
  taxCategory: line.taxCategory,
  dimensions: Option.liftPredicate(DimensionSet.keyOf(line.dimensions), String.isNonEmpty),
  note: line.note,
  expectedOn: line.expectedOn,
});

const differences = <Facts extends Readonly<Record<string, Option.Option<string>>>>(
  lineId: PurchaseOrder.Change["lineId"],
  before: Facts,
  after: Facts,
): ReadonlyArray<PurchaseOrder.Change> =>
  Array.flatMap(Record.toEntries(after), ([field, to]) => {
    const from = Option.flatten(Record.get(before, field));
    return Equal.equals(from, to) ? [] : [{ lineId, field, from, to }];
  });

const orderFacts = ({ note, supplierReference, expectedOn }: Order) => ({
  note,
  supplierReference,
  expectedOn,
});

/** What is different between an order and what it is to be. */
const changesOf = (before: Order, after: Order): ReadonlyArray<PurchaseOrder.Change> => [
  ...differences(Option.none(), orderFacts(before), orderFacts(after)),
  ...Array.flatMap(after.lines, (line) =>
    Option.match(
      Array.findFirst(before.lines, ({ id }) => id === line.id),
      {
        onNone: () => [
          {
            lineId: Option.some(line.id),
            field: "line",
            from: Option.none(),
            to: Option.some(`${textOf(line)} ${line.description}`),
          },
        ],
        onSome: (was) => differences(Option.some(line.id), lineFacts(was), lineFacts(line)),
      },
    ),
  ),
];

/** How much of a line cannot be taken back any more. */
const arrivedOf = ({ received, held }: Line) => sum(received, held);

/** What an amendment is to do. */
export type Amending = Pick<PurchaseOrder.Proposal, "header" | "lines" | "added" | "reason">;

/** An order as an amendment would leave it, unless less is left of a line than arrived. */
export const amendedOrder = (
  order: Order,
  { header, lines: changes, added }: Omit<Amending, "reason">,
  mode: Rounding.RoundingMode,
): Result.Result<Order, Refusal> =>
  Result.map(
    Array.reduce(
      changes,
      Result.succeed(order.lines),
      (settling: Result.Result<ReadonlyArray<Line>, Refusal>, { lineId, ...change }) =>
        Result.gen(function* () {
          const lines = yield* settling;
          const line = yield* lineOf(lines, lineId);
          yield* checkCurrency(order, pricesIn(change));

          const next = changedLine(line, change, mode);
          return isLessThan(next.quantity.amount, arrivedOf(line))
            ? yield* refused("already-received", "More than that has arrived", { lineId })
            : Array.map(lines, (each) => (each.id === lineId ? next : each));
        }),
    ),
    (lines) => settled(order, { ...header, lines: [...lines, ...added] }),
  );

/** An order after a change to it since it was sent, unless nothing changed. */
export const amended = (
  order: Order,
  next: Order,
  made: Audit.Stamp,
  reason: Option.Option<string>,
): Decided<Order> => {
  const changes = changesOf(order, next);
  return Array.isReadonlyArrayNonEmpty(changes)
    ? decided(
        next,
        {
          amendments: [
            ...order.amendments,
            { revision: order.amendments.length + 2, made: { ...made, reason }, changes },
          ],
        },
        (after) => [happened(PurchaseOrderEvent.Amended, PurchaseOrderEvent.expectedOf(after))],
      )
    : { next: order, events: [] };
};

/** How much of a line is to be cancelled. */
const offOf = (line: Line, wanted: PurchaseOrder.CancelInput["lines"]) =>
  wanted === undefined
    ? atLeastZero(subtract(line.quantity.amount, arrivedOf(line)))
    : BigDecimal.sumAll(
        Array.map(
          Array.filter(wanted, ({ lineId }) => lineId === line.id),
          ({ quantity }) => quantity,
        ),
      );

/** An order less some quantities, or whatever has not arrived: cancelled as a whole when nothing is left. */
export const cancelled = (
  order: Order,
  { lines: wanted }: PurchaseOrder.CancelInput,
  made: Audit.Stamp,
  reason: Option.Option<string>,
  mode: Rounding.RoundingMode,
): Result.Result<Decided<Order>, Refusal> =>
  Result.gen(function* () {
    const mark = Option.some({ ...made, reason });
    if (Option.isNone(order.sent)) {
      return wanted === undefined
        ? named(order, { cancelled: mark }, PurchaseOrderEvent.Cancelled)
        : yield* refused("not-sent", "Change the lines of an order that was not sent instead");
    }
    yield* Result.all(Array.map(wanted ?? [], ({ lineId }) => lineOf(order.lines, lineId)));
    if (Array.every(order.lines, (line) => BigDecimal.isZero(offOf(line, wanted)))) {
      return yield* refused("nothing-to-cancel", "All of it arrived or was cancelled");
    }
    const lines = Array.map(order.lines, (line) => ({
      line,
      off: offOf(line, wanted),
      left: subtract(line.quantity.amount, offOf(line, wanted)),
    }));
    const tooMuch = Array.findFirst(
      lines,
      ({ line, off, left }) => BigDecimal.isPositive(off) && isLessThan(left, arrivedOf(line)),
    );
    if (Option.isSome(tooMuch)) {
      return yield* refused("already-received", "More of it than that has arrived", {
        lineId: tooMuch.value.line.id,
      });
    }

    const next = settled(order, {
      lines: Array.map(lines, ({ line, off, left }) => {
        if (BigDecimal.isZero(off)) return line;
        const reduced = changedLine(line, { quantity: left }, mode);
        return new PurchaseOrder.OrderLine({
          ...fieldsOf(reduced),
          // Nothing is left to bring.
          ...(BigDecimal.isZero(left) && {
            freight: Option.none(),
            total: Money.make(Decimal.zero, order.currency),
          }),
          cancelled: sum(line.cancelled, off),
        });
      }),
    });
    return Array.every(next.lines, ({ quantity }) => BigDecimal.isZero(quantity.amount))
      ? named(next, { cancelled: mark }, PurchaseOrderEvent.Cancelled)
      : amended(order, next, made, reason);
  });

/** What a receipt says, before it is stamped. */
type Arriving = Omit<PurchaseOrder.Receipt, "at" | "by">;

/** Refuses what a kind of receipt can't say of a line. */
const checkReceived = (
  line: Line,
  { kind }: Arriving,
  { quantity, outcome }: PurchaseOrder.ReceivedLine,
): Result.Result<void, Refusal> => {
  if ((kind === "shipped") !== (line.kind === "dropship") && kind !== "inspected") {
    return Result.fail(
      BizError.invalid(
        ["lineId"],
        "A supplier ships what goes to a customer, and the rest arrives here",
      ),
    );
  }
  if (outcome !== "accepted" && kind === "shipped") {
    return Result.fail(BizError.invalid(["outcome"], "Nobody here sees what goes to a customer"));
  }
  if (outcome === "held" && kind === "inspected") {
    return Result.fail(BizError.invalid(["outcome"], "It is held already"));
  }
  return checkUnit(line, quantity);
};

const outcomeEvents = (order: Order, receipt: Arriving): ReadonlyArray<Happened> => {
  const { reference, kind } = receipt;
  const about = PurchaseOrderEvent.payloadOf(order);
  const moved = Array.flatMap(receipt.lines, ({ lineId, quantity, outcome, reason }) =>
    Array.map(
      Array.filter(order.lines, ({ id }) => id === lineId),
      (line) => ({
        ...PurchaseOrderEvent.movedOf(line, quantity),
        sales: line.sales,
        outcome,
        reason,
      }),
    ),
  );
  if (kind === "shipped") {
    return [
      happened(PurchaseOrderEvent.Shipped, {
        ...about,
        reference,
        lines: Array.map(moved, ({ outcome: _, reason: _reason, ...line }) => line),
      }),
    ];
  }
  const rejected = Array.filter(moved, ({ outcome }) => outcome === "rejected");
  return [
    happened(PurchaseOrderEvent.Received, {
      ...about,
      reference,
      kind,
      status: order.status,
      lines: Array.map(moved, ({ sales: _, ...line }) => line),
    }),
    ...(Array.isReadonlyArrayNonEmpty(rejected)
      ? [
          happened(PurchaseOrderEvent.ReturnRequested, {
            ...about,
            reference,
            lines: Array.map(rejected, ({ outcome: _, sales: _sales, ...line }) => line),
          }),
        ]
      : []),
  ];
};

/**
 * An order after something arrived, once for each reference. What another
 * module says happened is recorded even when it is more than was ordered;
 * `isStrict` refuses that.
 */
export const received = (
  order: Order,
  receipt: Arriving,
  stamp: Audit.Stamp,
  isStrict: boolean,
): Result.Result<Decided<Order>, Refusal> =>
  Result.gen(function* () {
    const { kind, reference } = receipt;
    if (Array.some(order.receipts, (each) => each.kind === kind && each.reference === reference)) {
      return { next: order, events: [] };
    }
    yield* Result.all(
      Array.map(receipt.lines, (each) =>
        Result.flatMap(lineOf(order.lines, each.lineId), (line) =>
          checkReceived(line, receipt, each),
        ),
      ),
    );
    if (kind === "inspected") {
      const isTooMuch = Array.some(order.lines, (line) =>
        isGreaterThan(
          inUnitOf(
            line,
            Array.map(
              Array.filter(receipt.lines, ({ lineId }) => lineId === line.id),
              ({ quantity }) => quantity,
            ),
          ),
          line.held,
        ),
      );
      if (isTooMuch) return yield* refused("more-than-held", "Less than that is held");
    }

    const next = settled(order, { receipts: [...order.receipts, { ...receipt, ...stamp }] });
    const isOver =
      isStrict &&
      Array.some(next.lines, (line) => {
        const before = Array.findFirst(order.lines, ({ id }) => id === line.id);
        return (
          isGreaterThan(arrivedOf(line), line.quantity.amount) &&
          Option.exists(before, (was) => isGreaterThan(arrivedOf(line), arrivedOf(was)))
        );
      });
    return isOver
      ? yield* refused("more-than-ordered", "That is more than was ordered")
      : { next, events: outcomeEvents(next, receipt) };
  });

/** Whether a line was billed for more than was accepted of it. */
export const isOverBilled = ({ billed, received: accepted }: Line) =>
  isGreaterThan(billed, accepted);

/** An order after finance had a bill or a credit note for it, once for each reference. */
export const billed = (
  order: Order,
  bill: PurchaseOrder.Bill,
): Result.Result<Decided<Order>, Refusal> =>
  Result.gen(function* () {
    const { kind, reference, lines } = bill;
    if (Array.some(order.bills, (each) => each.kind === kind && each.reference === reference)) {
      return { next: order, events: [] };
    }
    yield* Result.all(
      Array.map(lines, ({ lineId, quantity }) =>
        Result.flatMap(lineOf(order.lines, lineId), (line) => checkUnit(line, quantity)),
      ),
    );
    yield* checkCurrency(
      order,
      Array.map(lines, ({ amount }) => amount),
    );

    const about = { ...PurchaseOrderEvent.payloadOf(order), reference };
    return decided(order, { bills: [...order.bills, bill] }, (next) => {
      const over = Array.filter(
        next.lines,
        (line) => isOverBilled(line) && Array.some(lines, ({ lineId }) => lineId === line.id),
      );
      return [
        happened(PurchaseOrderEvent.Billed, { ...about, kind, currency: order.currency, lines }),
        ...(kind === "bill" && Array.isReadonlyArrayNonEmpty(over)
          ? [
              happened(PurchaseOrderEvent.OverBilled, {
                ...about,
                lineIds: Array.map(over, ({ id }) => id),
              }),
            ]
          : []),
      ];
    });
  });

/**
 * An order after finance said how much of a bill was paid, which replaces what
 * it said of that bill before. The bill may be heard of after its payment.
 */
export const paid = (order: Order, payment: PurchaseOrder.Payment): Decided<Order> => {
  const { reference, status } = payment;
  const before = Option.getOrElse(order.payments, () => Array.empty<PurchaseOrder.Payment>());
  const others = Array.filter(before, (each) => each.reference !== reference);
  const isKnown = Array.some(
    before,
    (each) => each.reference === reference && each.status === status,
  );
  return isKnown
    ? { next: order, events: [] }
    : decided(order, { payments: Option.some(Array.append(others, payment)) }, (next) => [
        happened(PurchaseOrderEvent.PaymentRecorded, {
          ...PurchaseOrderEvent.payloadOf(next),
          reference,
          status,
          paymentStatus: next.paymentStatus,
        }),
      ]);
};

/** What a receipt records of a line a command gives. */
export const receivedLine = ({
  lineId,
  quantity,
  outcome = "accepted",
  reason,
}: PurchaseOrder.ReceiveInput["lines"][number]): PurchaseOrder.ReceivedLine => ({
  lineId,
  quantity,
  outcome,
  reason: Option.fromUndefinedOr(reason),
});
