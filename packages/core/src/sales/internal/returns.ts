/** What sending goods back does to a return and its order. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import * as Percentage from "../../Percentage.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import type * as Line from "../Line.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesReturn from "../SalesReturn.js";
import * as SalesReturnEvent from "../SalesReturnEvent.js";
import { less, shareOf, totalOf } from "./amounts.js";
import * as Invoicing from "./invoicing.js";
import { type Decided, happened } from "../../internal/service.js";
import { violation } from "./service.js";
import { fieldsOf } from "../../internal/copying.js";

type Order = SalesOrder.SalesOrder;
type Return = SalesReturn.SalesReturn;
type ReturnLine = SalesReturn.ReturnLine;

const { min, subtract, sum } = BigDecimal;

/** A return and its order after a decision about both. */
export interface Settled {
  readonly order: Decided<Order>;
  readonly returned: Decided<Return>;
}

const withLine = (
  order: Order,
  id: Line.LineId,
  changesOf: (line: SalesOrder.OrderLine) => Partial<SalesOrder.OrderLine>,
): Order =>
  new SalesOrder.SalesOrder({
    ...fieldsOf(order),
    lines: Array.map(order.lines, (line) =>
      line.id === id ? new SalesOrder.OrderLine({ ...fieldsOf(line), ...changesOf(line) }) : line,
    ),
  });

/** An order that expects some goods back (`sales.not-returnable` when it has not shipped them). */
export const expected = (
  order: Order,
  lines: ReadonlyArray<ReturnLine>,
): Result.Result<Order, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const next = Array.reduce(lines, order, (each, { lineId, quantity }) =>
      withLine(each, lineId, ({ returning }) => ({ returning: sum(returning, quantity.amount) })),
    );
    const isTooMuch = Array.some(
      next.lines,
      (line) =>
        BigDecimal.isPositive(line.returning) &&
        (line.kind === "service" ||
          BigDecimal.isGreaterThan(
            sum(line.returned, line.returning),
            SalesOrder.fulfilledOf(line),
          )),
    );
    return isTooMuch
      ? yield* Result.fail(
          violation("not-returnable", "Only goods that shipped and are not back can be returned"),
        )
      : next;
  });

/** An order that no longer expects what has not come back of a return. */
export const unexpected = (order: Order, lines: ReadonlyArray<ReturnLine>): Order =>
  Array.reduce(lines, order, (next, { lineId, quantity, received }) =>
    withLine(next, lineId, ({ returning }) => ({
      returning: subtract(returning, subtract(quantity.amount, received)),
    })),
  );

const precise = new Rounding.RoundingPolicy({ mode: "half-even", scale: 12 });

/** What some of an order's line is, for the event that says it comes back. */
export const goods = (
  order: Order,
  each: Return,
  amountOf: (line: ReturnLine) => BigDecimal.BigDecimal,
): SalesReturnEvent.Goods =>
  SalesReturnEvent.goodsOf(
    each,
    Array.flatMap(each.lines, (line) => {
      const amount = amountOf(line);
      if (!BigDecimal.isPositive(amount)) return [];
      return Array.map(
        Array.filter(order.lines, ({ id }) => id === line.lineId),
        ({ parts, quantity }) => ({
          id: line.id,
          lineId: line.lineId,
          reason: line.reason,
          disposition: line.disposition,
          quantity: new Quantity.Quantity({ amount, unit: line.quantity.unit }),
          parts: Array.map(parts, (part) => ({
            variantId: part.variantId,
            quantity: new Quantity.Quantity({
              unit: part.quantity.unit,
              amount: Option.getOrElse(
                Decimal.divide(
                  BigDecimal.multiply(part.quantity.amount, amount),
                  quantity.amount,
                  precise,
                ),
                () => Decimal.zero,
              ),
            }),
          })),
        }),
      );
    }),
  );

type Receipt = SalesReturn.ReceiveInput["lines"][number];

const receivedOf = (
  line: ReturnLine,
  { quantity, disposition = line.disposition }: Receipt,
): Result.Result<ReturnLine, BizError.BusinessRuleViolation> => {
  const received = sum(line.received, quantity);
  if (BigDecimal.isGreaterThan(received, line.quantity.amount)) {
    return Result.fail(violation("more-than-authorised", "That is more than was to come back"));
  }
  return disposition !== line.disposition && !BigDecimal.isZero(line.received)
    ? Result.fail(violation("already-received", "What comes of the line was decided already"))
    : Result.succeed({ ...line, received, disposition });
};

interface Progress {
  readonly after: Order;
  readonly back: ReadonlyArray<ReturnLine>;
}

type Receiving = Result.Result<Progress, BizError.NotFound | BizError.BusinessRuleViolation>;

/** What one receipt makes of an order and of a return's lines. */
const arrived = ({ after, back }: Progress, receipt: Receipt): Receiving =>
  Result.gen(function* () {
    const line = yield* Result.fromOption(
      Array.findFirst(back, ({ id }) => id === receipt.id),
      () => new BizError.NotFound({ entity: "SalesReturnLine", id: receipt.id }),
    );
    const next = yield* receivedOf(line, receipt);

    const { quantity } = receipt;
    const { disposition } = next;
    return {
      back: Array.map(back, (other) => (other.id === next.id ? next : other)),
      after: withLine(after, line.lineId, ({ returning, returned, exchanged }) => ({
        returning: subtract(returning, quantity),
        returned: disposition === "repair" ? returned : sum(returned, quantity),
        exchanged: disposition === "replace" ? sum(exchanged, quantity) : exchanged,
      })),
    };
  });

/** A return, and its order, once some of the goods came back. */
export const received = (
  order: Order,
  each: Return,
  { lines, isLast = false }: SalesReturn.ReceiveInput,
): Result.Result<Settled, BizError.NotFound | BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { after, back } = yield* Array.reduce<Receipt, Receiving>(
      lines,
      Result.succeed({ after: order, back: each.lines }),
      (receiving, receipt) => Result.flatMap(receiving, (so) => arrived(so, receipt)),
    );

    const isAll = Array.every(back, (line) =>
      BigDecimal.equals(line.received, line.quantity.amount),
    );
    const isDone = isLast || isAll;
    const next = new SalesReturn.SalesReturn({
      ...fieldsOf(each),
      lines: back,
      status: isDone ? "received" : each.status,
    });
    const came = goods(order, next, (line) =>
      BigDecimal.sumAll(
        Array.map(
          Array.filter(lines, ({ id }) => id === line.id),
          ({ quantity }) => quantity,
        ),
      ),
    );
    return {
      order: { next: isDone ? unexpected(after, back) : after, events: [] },
      returned: {
        next,
        events: Array.isReadonlyArrayNonEmpty(came.lines)
          ? [happened(SalesReturnEvent.Received, came)]
          : [],
      },
    };
  });

/** How much of an order's line came back of a return, with one of some dispositions. */
const cameBack = (
  { lines }: Pick<Return, "lines">,
  id: Line.LineId,
  dispositions: ReadonlyArray<SalesReturn.Disposition>,
): BigDecimal.BigDecimal =>
  BigDecimal.sumAll(
    Array.map(
      Array.filter(
        lines,
        ({ lineId, disposition }) => lineId === id && Array.contains(dispositions, disposition),
      ),
      ({ received: amount }) => amount,
    ),
  );

/**
 * What to credit for a return: what was invoiced of it, less a fee for what is
 * restocked. Nothing when none of it was invoiced, as then it never will be.
 */
export const creditOf = (
  order: Order,
  each: Return,
  fee: Option.Option<Percentage.Percentage>,
  mode: Rounding.RoundingMode,
): Option.Option<SalesReturn.ReturnCredit> => {
  const credits = Array.flatMap(order.lines, (line) => {
    const back = cameBack(each, line.id, ["restock", "scrap"]);
    if (BigDecimal.isZero(back)) return [];
    const { quantity, amount } = Invoicing.creditable(order, line, mode);
    // Another return of the same line may wait for its own credit.
    const share = BigDecimal.isGreaterThan(quantity, back)
      ? { quantity: back, amount: shareOf(amount, back, quantity, mode) }
      : { quantity, amount };
    const within = Money.make(
      min(share.amount.amount, shareOf(line.total, back, line.quantity.amount, mode).amount),
      order.currency,
    );
    return [
      {
        charge: { lineId: line.id, quantity: share.quantity, amount: within },
        fee: Option.match(fee, {
          onNone: () => Money.make(Decimal.zero, order.currency),
          onSome: (percentage) =>
            shareOf(
              within,
              BigDecimal.multiply(
                cameBack(each, line.id, ["restock"]),
                Percentage.toFactor(percentage),
              ),
              back,
              mode,
            ),
        }),
      },
    ];
  });
  const charges = Array.filter(
    Array.map(credits, ({ charge }) => charge),
    ({ quantity, amount }) => Invoicing.isSome({ quantity, amount: amount.amount }),
  );
  if (!Array.isReadonlyArrayNonEmpty(charges)) return Option.none();
  const { currency } = order;
  const kept = totalOf(
    currency,
    Array.map(credits, (credit) => credit.fee),
  );
  const credited = totalOf(
    currency,
    Array.map(charges, ({ amount }) => amount),
  );
  return Option.some({ charges, fee: kept, total: less(credited, kept) });
};

/** How much of each of an order's lines is to be sent again. */
export const replacedOf = (order: Order, each: Return): ReadonlyArray<SalesOrder.LineQuantity> =>
  Array.filter(
    Array.map(order.lines, ({ id }) => ({ lineId: id, quantity: cameBack(each, id, ["replace"]) })),
    ({ quantity }) => BigDecimal.isPositive(quantity),
  );

/** What the goods of a return were sold for. */
export const valueOf = (
  order: Order,
  lines: ReadonlyArray<ReturnLine>,
  mode: Rounding.RoundingMode,
): Money.Money =>
  totalOf(
    order.currency,
    Array.flatMap(lines, ({ lineId, quantity }) =>
      Array.map(
        Array.filter(order.lines, ({ id }) => id === lineId),
        (line) => shareOf(line.total, quantity.amount, line.quantity.amount, mode),
      ),
    ),
  );
