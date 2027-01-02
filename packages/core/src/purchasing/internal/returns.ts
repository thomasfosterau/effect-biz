/** What the commands on a return to a supplier decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import type * as Rounding from "../../Rounding.js";
import type * as PurchaseOrder from "../PurchaseOrder.js";
import * as PurchaseOrderEvent from "../PurchaseOrderEvent.js";
import * as PurchaseReturn from "../PurchaseReturn.js";
import * as PurchaseReturnEvent from "../PurchaseReturnEvent.js";
import type * as ReturnedGoods from "../ReturnedGoods.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import { netPriceOf, shareOf, totalOf } from "./amounts.js";
import { amountIn, inUnitOf, lineOf, returned } from "./orders.js";

type Return = PurchaseReturn.PurchaseReturn;
type Refusal = BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError;

/** A line to send back, with the id it is to have. */
export type LineBack = PurchaseReturn.LineInput & { readonly id: PurchaseReturn.ReturnLineId };

/** What the supplier is expected to credit for some of a line: its price, without the freight. */
const creditOf = (
  line: PurchaseOrder.OrderLine,
  quantity: PurchaseReturn.LineInput["quantity"],
  mode: Rounding.RoundingMode,
): Money.Money =>
  shareOf(
    netPriceOf(line),
    quantity.amount,
    Option.match(
      Option.filter(line.contents, ({ unit }) => unit === quantity.unit),
      { onNone: () => Decimal.one, onSome: ({ amount }) => amount },
    ),
    mode,
  );

/** The lines of a return of an order, and what the supplier is to credit for them. */
export const linesOf = (
  { lines: ordered, currency }: PurchaseOrder.PurchaseOrder,
  wanted: ReadonlyArray<LineBack>,
  resolution: PurchaseReturn.Resolution,
  mode: Rounding.RoundingMode,
): Result.Result<Pick<Return, "lines" | "credit">, Refusal> =>
  Result.map(
    Result.all(
      Array.map(wanted, ({ id, lineId, quantity, reason, locationId, lot, note }) =>
        Result.gen(function* () {
          const line = yield* lineOf(ordered, lineId);
          yield* amountIn(line, [quantity]);

          return {
            id,
            lineId,
            quantity,
            reason,
            kind: line.kind,
            variantId: line.variantId,
            description: line.description,
            locationId: Option.fromUndefinedOr(locationId),
            lot: Option.fromUndefinedOr(lot),
            note: Option.fromUndefinedOr(note),
            credit:
              resolution === "credit"
                ? creditOf(line, quantity, mode)
                : Money.make(Decimal.zero, currency),
          };
        }),
      ),
    ),
    (lines) => ({
      lines,
      credit: totalOf(
        currency,
        Array.map(lines, ({ credit }) => credit),
      ),
    }),
  );

/** An order without what a return takes back, unless less than that is here. */
export const without = (
  order: PurchaseOrder.PurchaseOrder,
  { id, resolution, lines }: Pick<Return, "id" | "resolution" | "lines">,
  { at, by }: Audit.Stamp,
): Result.Result<PurchaseOrder.PurchaseOrder, Refusal> =>
  returned(order, {
    returnId: id,
    at,
    by,
    resolution,
    lines: Array.map(lines, ({ lineId, quantity }) => ({ lineId, quantity })),
  });

/** What of a return leaves the company's stock. */
export const leavingOf = (
  order: PurchaseOrder.PurchaseOrder,
  { id, companyId, warehouseId, lines }: Return,
): ReturnedGoods.Leaving => ({
  returnId: id,
  companyId,
  warehouseId,
  lines: Array.flatMap(lines, (each) =>
    Option.toArray(
      Option.gen(function* () {
        const line = yield* Array.findFirst(
          order.lines,
          ({ id: lineId, kind }) => lineId === each.lineId && kind === "goods",
        );

        return {
          id: each.id,
          variantId: yield* each.variantId,
          quantity: PurchaseOrderEvent.movedOf(line, each.quantity).quantity,
          reason: each.reason,
          locationId: each.locationId,
          lot: each.lot,
        };
      }),
    ),
  ),
});

/** A return whose goods left. */
export const sent = (
  each: Return,
  order: PurchaseOrder.PurchaseOrder,
  stamp: Audit.Stamp,
): Decided<Return> => {
  const next = new PurchaseReturn.PurchaseReturn({
    ...fieldsOf(each),
    status: "sent",
    sent: Option.some({ ...stamp, reason: Option.none() }),
  });
  return {
    next,
    events: [
      happened(PurchaseReturnEvent.Sent, {
        ...PurchaseReturnEvent.payloadOf(next),
        resolution: next.resolution,
        credit: next.credit,
        lines: Array.flatMap(next.lines, ({ id, lineId, kind, reason, quantity }) =>
          Array.map(
            Array.filter(order.lines, (line) => line.id === lineId),
            (line) => ({
              ...PurchaseOrderEvent.movedOf(line, quantity),
              id,
              kind,
              reason,
            }),
          ),
        ),
      }),
    ],
  };
};

/** A draft that was given up. */
export const givenUp = (
  each: Return,
  reason: Option.Option<string>,
  stamp: Audit.Stamp,
): Decided<Return> => {
  const next = new PurchaseReturn.PurchaseReturn({
    ...fieldsOf(each),
    status: "cancelled",
    cancelled: Option.some({ ...stamp, reason }),
  });
  return {
    next,
    events: [happened(PurchaseReturnEvent.Cancelled, PurchaseReturnEvent.payloadOf(next))],
  };
};

/** Whether credit notes have as much of each line as went back. */
const isCredited = (
  { lines }: Return,
  { lines: ordered }: PurchaseOrder.PurchaseOrder,
  credits: ReadonlyArray<PurchaseReturn.Credit>,
): boolean =>
  Array.every(ordered, (line) => {
    const of = (some: ReadonlyArray<PurchaseOrder.BilledLine | PurchaseReturn.ReturnLine>) =>
      inUnitOf(
        line,
        Array.flatMap(some, ({ lineId, quantity }) => (lineId === line.id ? [quantity] : [])),
      );
    return BigDecimal.isGreaterThanOrEqualTo(
      of(Array.flatMap(credits, (credit) => credit.lines)),
      of(lines),
    );
  });

/**
 * A return once finance has a credit note for it, or, as a `bill` with the
 * reference of one, no longer has. Each reference counts once.
 */
export const creditSettled = (
  each: Return,
  order: PurchaseOrder.PurchaseOrder,
  { kind, reference, at, lines }: PurchaseOrder.Bill,
): Decided<Return> => {
  const before = Option.getOrElse(each.credits, Array.empty<PurchaseReturn.Credit>);
  const others = Array.filter(before, (credit) => credit.reference !== reference);
  const isKnown = others.length < before.length;
  if (isKnown === (kind === "credit")) return { next: each, events: [] };
  const credits: ReadonlyArray<PurchaseReturn.Credit> =
    kind === "credit" ? [...others, { reference, at, lines }] : others;
  const isDone = isCredited(each, order, credits);
  const next = new PurchaseReturn.PurchaseReturn({
    ...fieldsOf(each),
    credits: Array.isReadonlyArrayNonEmpty(credits) ? Option.some(credits) : Option.none(),
    status: isDone ? "credited" : "sent",
  });
  return {
    next,
    events: [
      happened(
        kind === "credit" ? PurchaseReturnEvent.Credited : PurchaseReturnEvent.CreditVoided,
        { ...PurchaseReturnEvent.payloadOf(next), reference, isCredited: isDone },
      ),
    ],
  };
};
