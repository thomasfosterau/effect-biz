/**
 * What closing periods and years comes to: which days take postings, what a
 * command makes of the books, and the lines that close a year. A provider that
 * keeps a ledger itself applies these, as it does `./Rules`.
 *
 * See {@link yearOn} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type * as Company from "../Company.js";
import type * as Currency from "../Currency.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Money from "../Money.js";
import type * as Account from "./Account.js";
import type * as Journal from "./Journal.js";
import type * as Period from "./Period.js";
import * as Rules from "./Rules.js";

type Day = CalendarDate.CalendarDate;

type Ruled<A> = Result.Result<A, BizError.BusinessRuleViolation>;

/** The first day of something, and its last. */
export interface Span {
  /** The first day. */
  readonly from: Day;
  /** The last day. */
  readonly to: Day;
}

/** What of a company's ledger is closed. */
export type Extent = Pick<Period.Books, "closedTo" | "lockedTo" | "closedYears">;

/** The books of a company that has closed and chosen nothing. */
export const untouched: Extent & Pick<Period.Books, "latePostings" | "retainedEarningsId"> = {
  closedTo: Option.none(),
  lockedTo: Option.none(),
  latePostings: "next-open",
  retainedEarningsId: Option.none(),
  closedYears: [],
};

const later = O.max<Day>(O.String);
const earlier = O.min<Day>(O.String);

/** Whether a day is one of those up to another. */
const reaches = (to: Option.Option<Day>, day: Day) => Option.exists(to, (last) => day <= last);

const before = (day: Day) => CalendarDate.addDays(day, -1);
const after = (day: Day) => CalendarDate.addDays(day, 1);

/** Whether a day takes postings. */
export const statusOn = (
  { closedTo, lockedTo }: Pick<Period.Books, "closedTo" | "lockedTo">,
  day: Day,
): Period.Status => {
  if (reaches(lockedTo, day)) return "locked";
  return reaches(closedTo, day) ? "closed" : "open";
};

const pad = (part: number, digits: number) => `${part}`.padStart(digits, "0");

/** The fiscal year a day is in, had none ever been closed. */
const plainYear = ({ month, day }: Company.FiscalYearStart, on: Day): Span => {
  const startIn = (year: number) =>
    CalendarDate.CalendarDate.make(`${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`);
  const year = CalendarDate.year(on);
  const from = startIn(year) <= on ? startIn(year) : startIn(year - 1);
  return { from, to: before(CalendarDate.addMonths(from, 12)) };
};

/** The months of a year. The last one ends with it. */
const monthsOf = ({ from, to }: Span): ReadonlyArray<Span> =>
  Array.unfold(0, (index) => {
    const start = CalendarDate.addMonths(from, index);
    return start > to
      ? Option.none()
      : Option.some([
          { from: start, to: earlier(before(CalendarDate.addMonths(from, index + 1)), to) },
          index + 1,
        ]);
  });

/**
 * The fiscal year that a day is in, with its periods. A closed year stays as
 * it was when the company changes where its years start, and the next begins
 * the day after it, so it may be a short one.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Company from "@thomasfosterau/effect-biz/Company";
 * import * as Closing from "@thomasfosterau/effect-biz/ledger/Closing";
 *
 * const july = new Company.FiscalYearStart({ month: 7, day: 1 });
 * const day = CalendarDate.CalendarDate.make("2026-02-14");
 * const year = Closing.yearOn(july, Closing.untouched, day);
 * console.log(year.from, year.to, year.periods.length); // 2025-07-01 2026-06-30 12
 * ```
 */
export const yearOn = (start: Company.FiscalYearStart, books: Extent, on: Day): Period.Year => {
  const { closedYears } = books;
  const closed = Array.findFirst(closedYears, ({ from, to }) => from <= on && on <= to);
  const span = Option.getOrElse(closed, (): Span => {
    const { from, to } = plainYear(start, on);
    return {
      from: Option.match(
        Array.findLast(closedYears, (each) => each.to < on),
        { onNone: () => from, onSome: (each) => later(from, after(each.to)) },
      ),
      to: Option.match(
        Array.findFirst(closedYears, (each) => each.from > on),
        { onNone: () => to, onSome: (each) => earlier(to, before(each.from)) },
      ),
    };
  });
  return {
    from: span.from,
    to: span.to,
    isClosed: Option.isSome(closed),
    periods: Array.map(monthsOf(span), (each) => ({ ...each, status: statusOn(books, each.to) })),
  };
};

const refusal = (status: "closed" | "locked", date: Day) =>
  Rules.violation(`period-${status}`, `The period is ${status}`, { date });

/** Refuses to post by hand on a day that takes nothing from whoever asks. */
export const checkOpen = (
  books: Period.Books,
  date: Day,
  { mayPostToClosed }: { readonly mayPostToClosed: boolean },
): Rules.Checked => {
  const status = statusOn(books, date);
  return status === "open" || (status === "closed" && mayPostToClosed)
    ? Result.void
    : Result.fail(refusal(status, date));
};

/** The day that a module's posting counts on: its own, or the first open one if the company says so. */
export const openDay = (books: Period.Books, date: Day): Ruled<Day> => {
  const status = statusOn(books, date);
  if (status === "open") return Result.succeed(date);
  return books.latePostings === "refuse"
    ? Result.fail(refusal(status, date))
    : Result.succeed(Option.match(books.closedTo, { onNone: () => date, onSome: after }));
};

const checkBoundary = (
  start: Company.FiscalYearStart,
  books: Extent,
  day: Day,
  edge: "from" | "to",
): Rules.Checked =>
  Rules.refuseIf(
    !Array.some(yearOn(start, books, day).periods, (each) => each[edge] === day),
    edge === "to" ? "not-a-period-end" : "not-a-period-start",
    edge === "to" ? "No period ends on that day" : "No period starts on that day",
    { date: day },
  );

/** Refuses to change anything of a year that is closed. */
const checkYearOpen = ({ closedYears }: Extent, day: Day): Rules.Checked =>
  Rules.refuseIf(
    Array.some(closedYears, ({ to }) => day <= to),
    "year-closed",
    "The year is closed, or a later one is",
    { date: day },
  );

const extentOf = ({ closedTo, lockedTo, closedYears }: Extent): Extent => ({
  closedTo,
  lockedTo,
  closedYears,
});

/** The later of a day and one there may be. */
const atLeast = (to: Option.Option<Day>, day: Day) =>
  Option.some(Option.match(to, { onNone: () => day, onSome: (each) => later(each, day) }));

/** The books once every period up to a day is closed. */
export const close = (
  start: Company.FiscalYearStart,
  books: Period.Books,
  to: Day,
): Ruled<Extent> =>
  Result.map(checkBoundary(start, books, to, "to"), () => ({
    ...extentOf(books),
    closedTo: atLeast(books.closedTo, to),
  }));

/** The books once every period from a day is open. */
export const reopen = (
  start: Company.FiscalYearStart,
  books: Period.Books,
  from: Day,
): Ruled<Extent> =>
  Result.gen(function* () {
    yield* checkBoundary(start, books, from, "from");
    yield* checkYearOpen(books, from);
    yield* Rules.refuseIf(
      reaches(books.lockedTo, from),
      "period-locked",
      "A period is unlocked before it is reopened",
      { date: from },
    );

    return {
      ...extentOf(books),
      closedTo: reaches(books.closedTo, from) ? Option.some(before(from)) : books.closedTo,
    };
  });

/** The books once every period up to a day is locked, and so closed. */
export const lock = (start: Company.FiscalYearStart, books: Period.Books, to: Day): Ruled<Extent> =>
  Result.map(close(start, books, to), (closed) => ({
    ...closed,
    lockedTo: atLeast(books.lockedTo, to),
  }));

/** The books once no period from a day is locked. They stay closed. */
export const unlock = (
  start: Company.FiscalYearStart,
  books: Period.Books,
  from: Day,
): Ruled<Extent> =>
  Result.gen(function* () {
    yield* checkBoundary(start, books, from, "from");
    yield* checkYearOpen(books, from);

    return {
      ...extentOf(books),
      lockedTo: reaches(books.lockedTo, from) ? Option.some(before(from)) : books.lockedTo,
    };
  });

/** The year that closes on a day, which comes after the last one that was closed. */
export const yearToClose = (
  start: Company.FiscalYearStart,
  books: Period.Books,
  endsOn: Day,
): Ruled<Span> =>
  Result.gen(function* () {
    yield* checkYearOpen(books, endsOn);
    const { from, to } = yearOn(start, books, endsOn);
    const details = { date: endsOn };
    yield* Rules.refuseIf(to !== endsOn, "not-a-year-end", "No year ends on that day", details);
    yield* Rules.refuseIf(
      Option.exists(Array.last(books.closedYears), (last) => from !== after(last.to)),
      "earlier-year-open",
      "Years are closed one after another",
      details,
    );

    return { from, to };
  });

/** The books once a year is closed: its periods are locked with it. */
export const closeYear = (books: Period.Books, year: Period.ClosedYear): Extent => ({
  closedTo: atLeast(books.closedTo, year.to),
  lockedTo: atLeast(books.lockedTo, year.to),
  closedYears: Array.append(books.closedYears, year),
});

/** The year to reopen, which is the last that was closed, and the books once it is: its periods stay closed. */
export const reopenYear = (
  books: Period.Books,
  endsOn: Day,
): Ruled<{ readonly year: Period.ClosedYear; readonly next: Extent }> =>
  Result.gen(function* () {
    const details = { date: endsOn };
    const year = yield* Result.fromOption(
      Option.filter(Array.last(books.closedYears), ({ to }) => to === endsOn),
      () => Rules.violation("not-last-year", "It is not the last year that was closed", details),
    );
    yield* Rules.refuseIf(
      reaches(books.lockedTo, after(endsOn)),
      "period-locked",
      "The periods after the year are unlocked before it is reopened",
      details,
    );

    return {
      year,
      next: {
        closedTo: books.closedTo,
        lockedTo: Option.some(before(year.from)),
        closedYears: Array.dropRight(books.closedYears, 1),
      },
    };
  });

/** Refuses what cannot be the account that a year's profit or loss goes to. */
export const checkRetainedEarnings = (
  accountId: Account.AccountId,
  known: ReadonlyArray<Account.Account>,
): Rules.Checked =>
  Result.gen(function* () {
    yield* Rules.checkAccounts([{ accountId }], known, "module");
    yield* Rules.refuseIf(
      Array.some(known, ({ id, kind }) => id === accountId && kind !== "equity"),
      "not-equity",
      "Retained earnings are in an equity account",
      { accountId },
    );
  });

/** The account that a company chose for its retained earnings. */
export const retainedEarningsOf = ({
  retainedEarningsId,
}: Period.Books): Ruled<Account.AccountId> =>
  Result.fromOption(retainedEarningsId, () =>
    Rules.violation(
      "no-retained-earnings",
      "The company has not said which account its profit or loss goes to",
    ),
  );

/** An amount in lines that are each small enough to post. */
const linesOf = (
  accountId: Account.AccountId,
  side: Journal.Side,
  minor: bigint,
  currency: Currency.CurrencyCode,
): ReadonlyArray<Journal.Line> =>
  Array.unfold(minor, (left) => {
    if (left === 0n) return Option.none();
    const part = left > Rules.mostMinor ? Rules.mostMinor : left;
    return Option.some([
      {
        accountId,
        side,
        amount: Money.fromMinorUnits(part, currency),
        original: Option.none(),
        dimensions: DimensionSet.empty,
        memo: Option.none(),
      },
      left - part,
    ]);
  });

/**
 * The lines that take income and expense to retained earnings, given what
 * each of those accounts comes to at the end of the year: none when there is
 * nothing in them.
 */
export const closingLines = (
  totals: ReadonlyArray<{ readonly accountId: Account.AccountId } & Rules.Sums>,
  retainedEarningsId: Account.AccountId,
  currency: Currency.CurrencyCode,
): ReadonlyArray<Journal.Line> => {
  const sides = (accountId: Account.AccountId, { debit, credit }: Rules.Sums) => [
    ...linesOf(accountId, "debit", debit, currency),
    ...linesOf(accountId, "credit", credit, currency),
  ];
  const { debit, credit } = Rules.net(Array.reduce(totals, Rules.nothing, Rules.plus));
  return [
    ...Array.flatMap(totals, (total) => {
      const left = Rules.net(total);
      return sides(total.accountId, { debit: left.credit, credit: left.debit });
    }),
    ...sides(retainedEarningsId, { debit, credit }),
  ];
};
