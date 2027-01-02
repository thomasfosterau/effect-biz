/**
 * The financial statements: what a company earned over some days, what it has
 * at the end of one, and where its cash came from and went, by the groups of
 * its chart of accounts.
 *
 * See {@link BalanceSheet} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Money from "../Money.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";
import * as Period from "./Period.js";

const { code, name, parentId } = Account.Account.fields;

/** The most columns that a statement is compared with. */
export const maxCompared = 12;

/** The days that a column of a profit and loss is for. */
export const Span = Schema.Struct({
  /** The first day. */
  from: Period.Day,
  /** The last day. */
  to: Period.Day,
});

/** The days that a column of a profit and loss is for. */
export type Span = typeof Span.Type;

/** One amount for each column of the statement, in order. */
const Amounts = Schema.Array(Money.Money);

/** An account in a statement. */
export const Row = Schema.Struct({
  /** The account. */
  accountId: Account.AccountId,
  /** The group it is in, whose row is before this one. */
  parentId,
  /** Its short name. */
  code,
  /** What it is called. */
  name,
  /** Whether it is a group, whose amounts are what the accounts in it come to. */
  isGroup: Schema.Boolean,
  /** How many groups it is within. */
  depth: Schema.Int,
  /** What it came to, for each column. */
  amounts: Amounts,
});

/** An account in a statement. */
export type Row = typeof Row.Type;

/**
 * The accounts of one kind: each group, with what is in it after it, by code.
 * An account that comes to nothing in every column is left out.
 */
export const Section = Schema.Struct({
  /** The accounts and their groups. Do not add these up: a group's amounts are those of its accounts. */
  rows: Schema.Array(Row),
  /** What they come to, for each column. */
  totals: Amounts,
});

/** The accounts of one kind. */
export type Section = typeof Section.Type;

/**
 * What a company earned and spent. Income is more than zero when it was
 * earned, and an expense when it was spent. The journals that close a year
 * are left out, so closing one changes nothing here.
 */
export const ProfitAndLoss = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The columns: the days asked for, then those it is compared with. */
  periods: Schema.Array(Span),
  /** What was earned. */
  income: Section,
  /** What was spent. */
  expense: Section,
  /** The income less the expense, for each column: less than zero for a loss. */
  profit: Amounts,
});

/** What a company earned and spent. */
export type ProfitAndLoss = typeof ProfitAndLoss.Type;

/**
 * What a company has and owes at the end of a day. Each amount is more than
 * zero on the side that its kind of account is on. The net assets are equal
 * to the total equity, in every column.
 *
 * @example
 * ```ts
 * import * as FinancialStatement from "@thomasfosterau/effect-biz/ledger/FinancialStatement";
 *
 * console.log(Object.keys(FinancialStatement.BalanceSheet.fields).slice(0, 3));
 * // ["companyId", "days", "assets"]
 * ```
 */
export const BalanceSheet = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The columns: the day asked for, then those it is compared with. */
  days: Schema.Array(CalendarDate.CalendarDate),
  /** What it has. */
  assets: Section,
  /** What it owes. */
  liabilities: Section,
  /** What its owners put in, and what was kept of the years that were closed. */
  equity: Section,
  /** The profit of the fiscal year up to the day, until that year is closed. */
  currentEarnings: Amounts,
  /** The profit of earlier fiscal years that were not closed. */
  earlierEarnings: Amounts,
  /** The assets less the liabilities. */
  netAssets: Amounts,
  /** The equity with the earnings. */
  totalEquity: Amounts,
});

/** What a company has and owes at the end of a day. */
export type BalanceSheet = typeof BalanceSheet.Type;

/**
 * Where a company's cash came from and went to, starting from its profit. An
 * amount is more than zero for cash that came in. `Account.cashFlowOf` says
 * which part an account is in, and a group is in each part that one of its
 * accounts is in. The journals that close a year are left out.
 */
export const CashFlowStatement = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The columns: the days asked for, then those it is compared with. */
  periods: Schema.Array(Span),
  /** What was earned less what was spent, as on the profit and loss. */
  profit: Amounts,
  /**
   * What makes cash from operating of the profit: what was earned or spent and
   * not paid yet or paid before, and the income and expense of another part,
   * taken off here.
   */
  adjustments: Section,
  /** The cash from operating: the profit with the adjustments. */
  operating: Amounts,
  /** The cash from investing, such as buying equipment. */
  investing: Section,
  /** The cash from financing, such as loans and what owners put in. */
  financing: Section,
  /** The cash from all three. */
  change: Amounts,
  /** The cash at the start of the first day. */
  opening: Amounts,
  /** The cash at the end of the last day: the opening with the change. */
  closing: Amounts,
  /** What each account that is cash changed by, which comes to the change. */
  cash: Section,
});

/** Where a company's cash came from and went to. */
export type CashFlowStatement = typeof CashFlowStatement.Type;

/** Which profit and loss is wanted. */
export const ProfitAndLossInput = Schema.Struct({
  /** The first day: that of the fiscal year which the last day is in, unless given. */
  from: Schema.optionalKey(Period.Day),
  /** The last day: today, where the company is, unless given. */
  to: Schema.optionalKey(Period.Day),
  /** The days of further columns, such as the same months of the year before. */
  comparedWith: Schema.optionalKey(Schema.Array(Span).check(Schema.isMaxLength(maxCompared))),
});

/** Which profit and loss is wanted. */
export type ProfitAndLossInput = typeof ProfitAndLossInput.Type;

/** Which cash flow statement is wanted: of days, as a profit and loss is. */
export const CashFlowInput = ProfitAndLossInput;

/** Which cash flow statement is wanted. */
export type CashFlowInput = typeof CashFlowInput.Type;

/** Which balance sheet is wanted. */
export const BalanceSheetInput = Schema.Struct({
  /** The last day that counts: today, where the company is, unless given. */
  asAt: Schema.optionalKey(Period.Day),
  /** The days of further columns. */
  comparedWith: Schema.optionalKey(Schema.Array(Period.Day).check(Schema.isMaxLength(maxCompared))),
});

/** Which balance sheet is wanted. */
export type BalanceSheetInput = typeof BalanceSheetInput.Type;
