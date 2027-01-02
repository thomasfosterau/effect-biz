/** How the accounts of a company make up its financial statements. */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as CalendarDate from "../../CalendarDate.js";
import * as Money from "../../Money.js";
import * as Account from "../Account.js";
import type * as FinancialStatement from "../FinancialStatement.js";
import type * as FinancialStatements from "../FinancialStatements.js";
import type * as Rules from "../Rules.js";

type Day = CalendarDate.CalendarDate;

/** An amount for each column, in minor units. */
type Columns = ReadonlyArray<bigint>;

/** What an account came to in each column, more than zero for a debit. */
type Measure = (id: Account.AccountId) => Columns;

/** What an account shows in each column. */
type AmountsOf = (account: FinancialStatements.ChartAccount) => Columns;

const plus = (left: Columns, right: Columns): Columns =>
  Array.zipWith(left, right, (one, other) => one + other);
const minus = (left: Columns, right: Columns): Columns =>
  Array.zipWith(left, right, (one, other) => one - other);

const byCode: O.Order<FinancialStatements.ChartAccount> = O.mapInput(O.String, ({ code }) => code);

/** The days to read for a statement, in order and each once. */
export const daysOf = (days: Array.NonEmptyReadonlyArray<Day>): Array.NonEmptyReadonlyArray<Day> =>
  Array.sort(Array.dedupe(days), O.String);

/** The day before the first of some days. */
export const before = (day: Day): Day => CalendarDate.addDays(day, -1);

const debitOf = ({ debit, credit }: Rules.Sums) => debit - credit;

/** What was read of a ledger, by account and day. */
const indexed = ({ days }: FinancialStatements.Reading) => {
  const all = HashMap.fromIterable(
    Array.map(
      days,
      ({ day, totals }) =>
        [
          day,
          HashMap.fromIterable(Array.map(totals, (each) => [each.accountId, each] as const)),
        ] as const,
    ),
  );
  return (day: Day, id: Account.AccountId) =>
    Option.match(
      Option.flatMap(HashMap.get(all, day), (totals) => HashMap.get(totals, id)),
      {
        onNone: () => ({ posted: 0n, closing: 0n }),
        onSome: ({ posted, closing }) => ({ posted: debitOf(posted), closing: debitOf(closing) }),
      },
    );
};

/** The rows of an account and of what is in it, and what they come to. */
interface Branch {
  readonly rows: ReadonlyArray<FinancialStatement.Row>;
  readonly amounts: Columns;
}

/** What makes the sections of a statement of some columns. */
const sectioning = (
  { accounts, currency }: FinancialStatements.Reading,
  columns: number,
  measure: Measure,
) => {
  const none: Columns = Array.replicate(0n, columns);
  const total = (all: ReadonlyArray<Columns>) => Array.reduce(all, none, plus);
  const sorted = Array.sort(accounts, byCode);
  const money = Array.map((minor: bigint) => Money.fromMinorUnits(minor, currency));

  /** What some accounts come to, in the groups among them. */
  const sectionOver = (
    isOver: (account: FinancialStatements.ChartAccount) => boolean,
    amountsOf: AmountsOf,
  ) => {
    const mine = Array.filter(sorted, isOver);
    const isMine = (id: Account.AccountId) => Array.some(mine, (each) => each.id === id);

    /** An account, or a group with what is in it; nothing for what comes to nothing. */
    const rowsOf = (account: FinancialStatements.ChartAccount, depth: number): Branch => {
      const inside = account.isGroup
        ? Array.map(
            Array.filter(mine, ({ parentId }) => Option.contains(parentId, account.id)),
            (each) => rowsOf(each, depth + 1),
          )
        : [];
      const amounts = account.isGroup
        ? total(Array.map(inside, (each) => each.amounts))
        : amountsOf(account);
      const below = Array.flatMap(inside, ({ rows }) => rows);
      const isLeft =
        Array.isReadonlyArrayNonEmpty(below) || Array.some(amounts, (minor) => minor !== 0n);
      const { id, parentId, code, name, isGroup } = account;
      return {
        amounts,
        rows: isLeft
          ? [
              { accountId: id, parentId, code, name, isGroup, depth, amounts: money(amounts) },
              ...below,
            ]
          : [],
      };
    };

    const top = Array.map(
      Array.filter(mine, ({ parentId }) => !Option.exists(parentId, isMine)),
      (each) => rowsOf(each, 0),
    );
    const totals = total(Array.map(top, ({ amounts }) => amounts));
    return {
      totals,
      section: { rows: Array.flatMap(top, ({ rows }) => rows), totals: money(totals) },
    };
  };

  const debits: AmountsOf = ({ id }) => measure(id);
  const credits: AmountsOf = ({ id }) => minus(none, measure(id));
  /** What the accounts of a kind come to, on its own side. */
  const sectionOf = (kind: Account.Kind) =>
    sectionOver(
      (each) => each.kind === kind,
      kind === "asset" || kind === "expense" ? debits : credits,
    );
  return { money, none, debits, credits, sectionOver, sectionOf };
};

const isNominal = ({ kind }: FinancialStatements.ChartAccount) =>
  kind === "income" || kind === "expense";

/** What journals posted to an account in each period, but for those that close a year. */
const postedIn = (
  reading: FinancialStatements.Reading,
  periods: ReadonlyArray<FinancialStatement.Span>,
): Measure => {
  const at = indexed(reading);
  return (id) =>
    Array.map(periods, ({ from, to }) => at(to, id).posted - at(before(from), id).posted);
};

/** The profit and loss, of a reading at the end of each period and of the day before it. */
export const profitAndLoss = (
  reading: FinancialStatements.Reading,
  periods: ReadonlyArray<FinancialStatement.Span>,
): Omit<FinancialStatement.ProfitAndLoss, "companyId"> => {
  const { money, sectionOf } = sectioning(reading, periods.length, postedIn(reading, periods));
  const income = sectionOf("income");
  const expense = sectionOf("expense");
  return {
    periods,
    income: income.section,
    expense: expense.section,
    profit: money(minus(income.totals, expense.totals)),
  };
};

/**
 * The cash flow statement, of a reading as for the profit and loss. Debits are
 * equal to credits, so what the accounts that are not cash were credited is
 * what the cash was debited.
 */
export const cashFlow = (
  reading: FinancialStatements.Reading,
  periods: ReadonlyArray<FinancialStatement.Span>,
): Omit<FinancialStatement.CashFlowStatement, "companyId"> => {
  const at = indexed(reading);
  const { money, none, debits, credits, sectionOver, sectionOf } = sectioning(
    reading,
    periods.length,
    postedIn(reading, periods),
  );
  /** The accounts of one part, in the groups that any of them is in. */
  const partOf = (part: Account.CashFlow, amountsOf: AmountsOf) =>
    sectionOver(
      () => true,
      (each) => (Account.cashFlowOf(each) === part ? amountsOf(each) : none),
    );
  const cashAt = (dayOf: (period: FinancialStatement.Span) => Day): Columns =>
    Array.map(periods, (period) =>
      Array.reduce(reading.accounts, 0n, (sum, each) => {
        const { posted, closing } = at(dayOf(period), each.id);
        return Account.cashFlowOf(each) === "cash" ? sum + posted + closing : sum;
      }),
    );

  const profit = minus(sectionOf("income").totals, sectionOf("expense").totals);
  const adjustments = sectionOver(
    () => true,
    (each) => {
      const isOperating = Account.cashFlowOf(each) === "operating";
      // The profit has every income and expense: those of another part come off it.
      if (isNominal(each)) return isOperating ? none : debits(each);
      return isOperating ? credits(each) : none;
    },
  );
  const investing = partOf("investing", credits);
  const financing = partOf("financing", credits);
  const operating = plus(profit, adjustments.totals);
  return {
    periods,
    profit: money(profit),
    adjustments: adjustments.section,
    operating: money(operating),
    investing: investing.section,
    financing: financing.section,
    change: money(plus(operating, plus(investing.totals, financing.totals))),
    opening: money(cashAt(({ from }) => before(from))),
    closing: money(cashAt(({ to }) => to)),
    cash: partOf("cash", debits).section,
  };
};

/** A day, with the first of the fiscal year that it is in. */
export interface YearToDate {
  readonly day: Day;
  readonly start: Day;
}

/**
 * The profit that no closing took to retained earnings yet: of the year that
 * a day is in, and of those before. A year that is closed by then took what
 * earlier ones left with it.
 */
const earningsOf = (reading: FinancialStatements.Reading, { day, start }: YearToDate) => {
  const at = indexed(reading);
  const nominal = Array.filter(reading.accounts, isNominal);
  const profitAt = (on: Day) =>
    Array.reduce(nominal, 0n, (sum, { id }) => {
      const { posted, closing } = at(on, id);
      return sum - posted - closing;
    });
  const isClosed = Array.some(
    nominal,
    ({ id }) => at(day, id).closing !== at(before(start), id).closing,
  );

  const left = profitAt(day);
  const earlier = isClosed ? 0n : profitAt(before(start));
  return { current: left - earlier, earlier };
};

/** The balance sheet, of a reading at each day and the day before its fiscal year. */
export const balanceSheet = (
  reading: FinancialStatements.Reading,
  columns: ReadonlyArray<YearToDate>,
): Omit<FinancialStatement.BalanceSheet, "companyId"> => {
  const at = indexed(reading);
  const { money, sectionOf } = sectioning(reading, columns.length, (id) =>
    Array.map(columns, ({ day }) => {
      const { posted, closing } = at(day, id);
      return posted + closing;
    }),
  );
  const assets = sectionOf("asset");
  const liabilities = sectionOf("liability");
  const equity = sectionOf("equity");
  const earnings = Array.map(columns, (each) => earningsOf(reading, each));
  const current = Array.map(earnings, (each) => each.current);
  const earlier = Array.map(earnings, (each) => each.earlier);
  return {
    days: Array.map(columns, ({ day }) => day),
    assets: assets.section,
    liabilities: liabilities.section,
    equity: equity.section,
    currentEarnings: money(current),
    earlierEarnings: money(earlier),
    netAssets: money(minus(assets.totals, liabilities.totals)),
    totalEquity: money(plus(equity.totals, plus(current, earlier))),
  };
};
