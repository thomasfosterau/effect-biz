/** What to credit of an order's invoices for what came back of it. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as Money from "../../Money.js";
import * as Quantity from "../../Quantity.js";
import * as SalesOrder from "../../sales/SalesOrder.js";
import type * as SalesReturn from "../../sales/SalesReturn.js";
import type * as CreditNote from "../CreditNote.js";
import type * as Document from "../Document.js";
import type * as Invoice from "../Invoice.js";

/** What is to be credited of an order's line. */
export interface Wanted {
  /** The order's line. */
  readonly lineId: string;
  /** How much of it. It is zero where the order was invoiced by milestones. */
  readonly quantity: BigDecimal.BigDecimal;
  /** What is given back for it, once the fee is kept. */
  readonly net: BigDecimal.BigDecimal;
  /** What came back of the line in the first place: what it was sold for, and what is given back of that. */
  readonly of: { readonly gross: BigDecimal.BigDecimal; readonly net: BigDecimal.BigDecimal };
}

/** What is known of an invoice's credit notes. */
export type Noted = Pick<
  CreditNote.CreditNote,
  "id" | "invoiceId" | "lines" | "status" | "requestKey" | "audit"
>;

const min = O.min(BigDecimal.Order);
const max = O.max(BigDecimal.Order);

const sumOf = <A>(items: ReadonlyArray<A>, read: (item: A) => BigDecimal.BigDecimal) =>
  BigDecimal.sumAll(Array.map(items, read));

const counted = ({ quantity }: Pick<Document.Line, "quantity">) =>
  Option.match(quantity, { onNone: () => Decimal.zero, onSome: ({ amount }) => amount });

/** How much of a line that came back was restocked, which is what the fee is kept for. */
const restockedOf = (
  { lines }: Pick<SalesReturn.SalesReturn, "lines">,
  { lineId, amount }: SalesOrder.Charge,
) => {
  const back = Array.filter(
    lines,
    (line) =>
      line.lineId === lineId && Array.contains(["restock", "scrap"] as const, line.disposition),
  );
  const restocked = Array.filter(back, ({ disposition }) => disposition === "restock");
  return BigDecimal.multiply(
    amount.amount,
    Option.getOrElse(
      BigDecimal.divide(
        sumOf(restocked, ({ received }) => received),
        sumOf(back, ({ received }) => received),
      ),
      () => Decimal.zero,
    ),
  );
};

/** What to credit for a return, with its fee shared among the lines that were restocked. */
export const wantedOf = (
  each: Pick<SalesReturn.SalesReturn, "lines" | "credit">,
): Result.Result<ReadonlyArray<Wanted>, BizError.BusinessRuleViolation> =>
  Option.match(each.credit, {
    onNone: () => Result.succeed([]),
    onSome: ({ charges, fee }) => {
      if (!Array.isReadonlyArrayNonEmpty(charges)) return Result.succeed([]);
      const shares = Money.isZero(fee)
        ? Result.succeed(Array.map(charges, () => fee))
        : Money.allocate(
            fee,
            Array.map(charges, (charge) => restockedOf(each, charge)),
            Money.halfEven(fee.currency),
          );
      return Result.map(shares, (fees) =>
        Array.zipWith(charges, fees, ({ lineId, quantity, amount: { amount } }, kept) => {
          const net = max(BigDecimal.subtract(amount, kept.amount), Decimal.zero);
          return { lineId, quantity, net, of: { gross: amount, net } };
        }),
      );
    },
  });

const isFor =
  (orderId: SalesOrder.SalesOrderId, lineId: string) =>
  ({ source }: Pick<Document.Line, "source">) =>
    Option.exists(
      source,
      (named) =>
        named.document.entityKind === SalesOrder.ENTITY &&
        named.document.entityId === orderId &&
        named.lineId === lineId,
    );

/** What is still to be credited, after the credit notes that were raised for the same return. */
export const beyond = (
  orderId: SalesOrder.SalesOrderId,
  wanted: ReadonlyArray<Wanted>,
  raised: ReadonlyArray<Pick<Noted, "lines">>,
): ReadonlyArray<Wanted> =>
  Array.map(wanted, (each) => {
    const lines = Array.filter(
      Array.flatMap(raised, (note) => note.lines),
      isFor(orderId, each.lineId),
    );
    return {
      ...each,
      quantity: max(BigDecimal.subtract(each.quantity, sumOf(lines, counted)), Decimal.zero),
      net: max(
        BigDecimal.subtract(
          each.net,
          sumOf(lines, ({ amount }) => amount.amount),
        ),
        Decimal.zero,
      ),
    };
  });

/** Whether a credit note takes something off its invoice, or is about to. */
const counts = (note: Noted) =>
  note.status === "issued" ||
  // A draft of somebody's holds nothing back. One that was raised for a return will be issued.
  (note.status === "draft" && Option.isSome(note.requestKey) && !Audit.isArchived(note));

/** What is taken of one of an invoice's lines. */
interface Taken {
  readonly line: CreditNote.LineInput;
  readonly quantity: BigDecimal.BigDecimal;
  readonly net: BigDecimal.BigDecimal;
}

/** How much of what is wanted one of an invoice's lines can give. */
const takeOf = (
  wanted: Wanted,
  line: Document.Line,
  notes: ReadonlyArray<Noted>,
): Option.Option<Taken> => {
  const earlier = Array.filter(
    Array.flatMap(Array.filter(notes, counts), (note: Noted) => note.lines),
    ({ id }) => id === line.id,
  );
  const { currency } = line.amount;
  const room = BigDecimal.subtract(
    line.amount.amount,
    sumOf(earlier, ({ amount }) => amount.amount),
  );
  const taken = Option.match(line.quantity, {
    onNone: () => ({ quantity: Decimal.zero, net: min(wanted.net, room) }),
    onSome: (whole) => {
      const left = BigDecimal.subtract(whole.amount, sumOf(earlier, counted));
      if (BigDecimal.isGreaterThanOrEqualTo(left, wanted.quantity)) {
        return { quantity: wanted.quantity, net: min(wanted.net, room) };
      }
      // All that is left of the line comes back. A fee that was kept of it earlier stays kept.
      const share = Option.getOrElse(
        Decimal.divide(
          BigDecimal.multiply(BigDecimal.multiply(line.amount.amount, left), wanted.of.net),
          BigDecimal.multiply(whole.amount, wanted.of.gross),
          Money.halfEven(currency),
        ),
        () => Decimal.zero,
      );
      return { quantity: max(left, Decimal.zero), net: min(min(wanted.net, share), room) };
    },
  });
  return BigDecimal.isPositive(taken.net)
    ? Option.some({
        ...taken,
        line: {
          lineId: line.id,
          amount: Money.make(taken.net, currency),
          ...(BigDecimal.isPositive(taken.quantity) &&
            Option.isSome(line.quantity) && {
              quantity: new Quantity.Quantity({
                amount: taken.quantity,
                unit: line.quantity.value.unit,
              }),
            }),
        },
      })
    : Option.none();
};

/** What is found on an invoice to credit, and what is then left to find on another. */
export interface Found {
  /** What to credit of the invoice. */
  readonly lines: ReadonlyArray<CreditNote.LineInput>;
  /** What is still wanted. */
  readonly left: ReadonlyArray<Wanted>;
}

/** What an invoice can give of what is wanted, and what is then left to find on another. */
export const takeFrom = (
  orderId: SalesOrder.SalesOrderId,
  invoice: Pick<Invoice.Invoice, "id" | "lines">,
  notes: ReadonlyArray<Noted>,
  wanted: ReadonlyArray<Wanted>,
): Found => {
  const own = Array.filter(notes, ({ invoiceId }) => invoiceId === invoice.id);
  const found = Array.map(wanted, (each) =>
    Array.reduce(
      Array.filter(invoice.lines, isFor(orderId, each.lineId)),
      { lines: Array.empty<CreditNote.LineInput>(), left: each },
      (so, line) =>
        Option.match(takeOf(so.left, line, own), {
          onNone: () => so,
          onSome: (taken) => ({
            lines: [...so.lines, taken.line],
            left: {
              ...so.left,
              quantity: BigDecimal.subtract(so.left.quantity, taken.quantity),
              net: BigDecimal.subtract(so.left.net, taken.net),
            },
          }),
        }),
    ),
  );
  return {
    lines: Array.flatMap(found, ({ lines }) => lines),
    left: Array.map(found, ({ left }) => left),
  };
};

/** Whether anything is still to be credited. */
export const isLeft = (wanted: ReadonlyArray<Wanted>): boolean =>
  Array.some(wanted, ({ net }) => BigDecimal.isPositive(net));
