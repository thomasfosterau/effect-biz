/** What receivables and their allocations come to, by day. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import type * as AgeingBands from "../../AgeingBands.js";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Currency from "../../Currency.js";
import * as Money from "../../Money.js";
import type * as Party from "../../party/Party.js";
import type * as Ageing from "../Ageing.js";
import type * as Allocation from "../Allocation.js";
import type * as Receivable from "../Receivable.js";
import type * as Statement from "../Statement.js";

/** A change of what a customer owes by a receivable: more above zero, and less below it. */
export interface Entry {
  /** The receivable. */
  readonly receivableId: Receivable.ReceivableId;
  /** What tells it from the receivable's others. It never changes. */
  readonly key: string;
  /** The day it counts from. */
  readonly on: CalendarDate.CalendarDate;
  /** By how much, in minor units of the receivable's currency. */
  readonly amount: bigint;
  /** That in minor units of the company's base currency, at the receivable's rate. */
  readonly base: bigint;
}

type Entries = Result.Result<ReadonlyArray<Entry>, BizError.BusinessRuleViolation>;

const minorUnitsOf = (amount: Money.Money, base: Money.Money) =>
  Result.all({ amount: Money.toMinorUnits(amount), base: Money.toMinorUnits(base) });

/** An entry, and where something was taken back, the one that undoes it. */
const withReversal = (
  { key, ...entry }: Entry,
  reversal: string,
  takenBack: Option.Option<Receivable.TakenBack>,
): ReadonlyArray<Entry> => [
  { key, ...entry },
  ...Option.toArray(
    Option.map(takenBack, ({ on }) => ({
      ...entry,
      key: reversal,
      on,
      amount: -entry.amount,
      base: -entry.base,
    })),
  ),
];

/** The key of the entry that a receivable begins with. */
export const RECORDED = "recorded";

/** The key of the one that takes it back. */
export const CANCELLED = "cancelled";

/** What recording a receivable, and cancelling it, changed of what its customer owes. One is only ever added. */
export const entriesOf = ({
  id,
  kind,
  amount,
  base,
  date,
  cancelled,
}: Receivable.Receivable): Entries =>
  Result.map(minorUnitsOf(amount, base), (minor) => {
    const sign = kind === "owed" ? 1n : -1n;
    return withReversal(
      {
        receivableId: id,
        key: RECORDED,
        on: date,
        amount: sign * minor.amount,
        base: sign * minor.base,
      },
      CANCELLED,
      cancelled,
    );
  });

/** What an allocation, and undoing it, changed of its two receivables. They add up to nothing. */
export const allocationEntriesOf = ({
  id,
  owedId,
  creditId,
  amount,
  base,
  creditBase,
  on,
  undone,
}: Allocation.Allocation): Entries => {
  const key = `allocation/${id}`;
  const entry = { key, on };
  return Result.map(
    Result.all([minorUnitsOf(amount, base), minorUnitsOf(amount, creditBase)]),
    ([owed, credit]) => [
      ...withReversal(
        { ...entry, receivableId: owedId, amount: -owed.amount, base: -owed.base },
        `${key}/undone`,
        undone,
      ),
      ...withReversal({ ...entry, ...credit, receivableId: creditId }, `${key}/undone`, undone),
    ],
  );
};

/** What is outstanding of a customer in one part of an ageing, in minor units. */
export interface Part {
  readonly customerId: Party.PartyId;
  readonly currency: Currency.CurrencyCode;
  /** Which part: 0 is what is not past due, 1 the first band, and {@link creditPart} the credits. */
  readonly index: number;
  readonly amount: bigint;
}

/** The part of an ageing that is the customers' credits, after every band and what is later than them. */
export const creditPart = (bands: AgeingBands.AgeingBands): number => bands.length + 2;

const byCustomer: O.Order<Part> = O.combine(
  O.mapInput(O.String, ({ customerId }) => customerId),
  O.mapInput(O.String, ({ currency }) => currency),
);

const sumOf = (parts: ReadonlyArray<Part>, currency: Currency.CurrencyCode) =>
  Money.fromMinorUnits(
    Array.reduce(parts, 0n, (sum, { amount }) => sum + amount),
    currency,
  );

/** The rows of an ageing with these bands, without those with nothing in any. */
export const rowsOf = (
  parts: ReadonlyArray<Part>,
  bands: AgeingBands.AgeingBands,
): ReadonlyArray<Ageing.Row> =>
  Array.match(
    Array.sort(
      Array.filter(parts, ({ amount }) => amount !== 0n),
      byCustomer,
    ),
    {
      onEmpty: () => [],
      onNonEmpty: (owed) =>
        Array.map(
          Array.groupWith(owed, (left, right) => byCustomer(left, right) === 0),
          (own) => {
            const { customerId, currency } = Array.headNonEmpty(own);
            const inPart = (at: number) =>
              sumOf(
                Array.filter(own, ({ index }) => index === at),
                currency,
              );
            const { amount: credit } = inPart(creditPart(bands));
            return {
              customerId,
              currency,
              notDue: inPart(0),
              overdue: Array.makeBy(bands.length + 1, (band) => inPart(band + 1)),
              credit: Money.make(BigDecimal.negate(credit), currency),
              total: sumOf(own, currency),
            };
          },
        ),
    },
  );

/** What a document changed of what a customer owes on a day, in minor units: all of its instalments together. */
export interface Movement extends Pick<
  Statement.Line,
  "on" | "document" | "number" | "isTakenBack"
> {
  readonly currency: Currency.CurrencyCode;
  readonly amount: bigint;
}

const inOrder: O.Order<Movement> = O.combineAll([
  O.mapInput(O.String, ({ on }: Movement) => on),
  O.mapInput(O.Boolean, ({ isTakenBack }: Movement) => isTakenBack),
  O.mapInput(O.String, ({ number }: Movement) => number),
  O.mapInput(O.String, ({ document }: Movement) => document.entityId),
]);

/** Refuses a period that ends before it begins. */
export const checkPeriod = ({
  from,
  to,
}: Pick<Statement.Statement, "from" | "to">): Result.Result<void, BizError.ValidationError> =>
  from <= to
    ? Result.void
    : Result.fail(BizError.invalid(["from"], "It is after the last day of the statement"));

/** A customer's accounts, of what they owed in each currency before a period and what happened in it. */
export const accountsOf = (
  opening: ReadonlyArray<{ readonly currency: Currency.CurrencyCode; readonly amount: bigint }>,
  movements: ReadonlyArray<Movement>,
): ReadonlyArray<Statement.Account> => {
  const owed = Array.filter(opening, ({ amount }) => amount !== 0n);
  const currencies = Array.sort(
    Array.dedupe(Array.map([...owed, ...movements], ({ currency }) => currency)),
    O.String,
  );
  return Array.map(currencies, (currency) => {
    const before = Array.reduce(
      Array.filter(owed, (each) => each.currency === currency),
      0n,
      (sum, { amount }) => sum + amount,
    );
    const money = (minor: bigint) => Money.fromMinorUnits(minor, currency);
    const [closing, lines] = Array.mapAccum(
      Array.sort(
        Array.filter(movements, (each) => each.currency === currency),
        inOrder,
      ),
      before,
      (balance, { on, document, number, isTakenBack, amount }) => {
        const after = balance + amount;
        const line = { on, document, number, isTakenBack };
        return [after, { ...line, amount: money(amount), balance: money(after) }];
      },
    );
    return { currency, opening: money(before), lines, closing: money(closing) };
  });
};
