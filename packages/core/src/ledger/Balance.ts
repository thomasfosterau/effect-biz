/**
 * What is in a company's ledger: the trial balance, and what was posted to
 * one account.
 *
 * See {@link TrialBalance} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as DimensionSet from "../DimensionSet.js";
import * as EntityRef from "../EntityRef.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Page from "../Page.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";
import * as Journal from "./Journal.js";

const { code, name, kind } = Account.Account.fields;

/** An account in the trial balance, on the side that it has more on. */
export const Row = Schema.Struct({
  /** The account. */
  accountId: Account.AccountId,
  /** Its short name. */
  code,
  /** What it is called. */
  name,
  /** What it keeps track of. */
  kind,
  /** What it was debited more than credited; zero when it was not. */
  debit: Money.Money,
  /** What it was credited more than debited; zero when it was not. */
  credit: Money.Money,
});

/** An account in the trial balance. */
export type Row = typeof Row.Type;

/**
 * Every account of a company with something in it as at a day, by code. The
 * two totals are equal.
 *
 * @example
 * ```ts
 * import * as Balance from "@thomasfosterau/effect-biz/ledger/Balance";
 *
 * console.log(Object.keys(Balance.TrialBalance.fields)); // ["companyId", "asAt", "rows", "debit", "credit"]
 * ```
 */
export const TrialBalance = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The last day that counts. */
  asAt: CalendarDate.CalendarDate,
  /** The accounts. */
  rows: Schema.Array(Row),
  /** What they come to on the debit side. */
  debit: Money.Money,
  /** What they come to on the credit side. */
  credit: Money.Money,
});

/** Every account of a company with something in it as at a day. */
export type TrialBalance = typeof TrialBalance.Type;

/** Which trial balance is wanted. */
export const TrialBalanceInput = Schema.Struct({
  /** The last day that counts: today, where the company is, unless given. */
  asAt: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Which trial balance is wanted. */
export type TrialBalanceInput = typeof TrialBalanceInput.Type;

/** What was posted to an account with one value of a dimension, on the side that there is more on. */
export const DimensionRow = Schema.Struct({
  ...Row.fields,
  /** The value: none for what was posted without any of the dimension. */
  valueId: Schema.OptionFromNullOr(DimensionSet.ValueId),
});

/** What was posted to an account with one value of a dimension. */
export type DimensionRow = typeof DimensionRow.Type;

/** What was posted to the accounts of a company over some days, by the values of a dimension. */
export const ByDimension = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The dimension. */
  dimension: DimensionSet.Code,
  /** The first day that counts: none for the beginning. */
  from: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last day that counts. */
  to: CalendarDate.CalendarDate,
  /** The accounts by code, each with a row for every value that it has anything of. */
  rows: Schema.Array(DimensionRow),
});

/** What was posted to the accounts of a company over some days, by the values of a dimension. */
export type ByDimension = typeof ByDimension.Type;

/** Which balances by dimension are wanted. */
export const ByDimensionInput = Schema.Struct({
  /** The dimension. */
  dimension: DimensionSet.Code,
  /** The first day that counts: the beginning unless given. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day that counts: today, where the company is, unless given. */
  to: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Which balances by dimension are wanted. */
export type ByDimensionInput = typeof ByDimensionInput.Type;

/** What one journal posted to an account. */
export const Entry = Schema.Struct({
  /** The journal. */
  journalId: Journal.JournalId,
  /** Its number. */
  number: Schema.OptionFromNullOr(NumberSequence.DocumentNumber),
  /** The day it counts on. */
  date: CalendarDate.CalendarDate,
  /** What it is for. */
  description: Journal.Journal.fields.description,
  /** The document that a module recorded it for. */
  source: Schema.OptionFromNullOr(EntityRef.EntityRef),
  /** What it debited the account. */
  debit: Money.Money,
  /** What it credited the account. */
  credit: Money.Money,
});

/** What one journal posted to an account. */
export type Entry = typeof Entry.Type;

/**
 * What was posted to an account over some days. A balance is what was
 * debited less what was credited, so one of income, say, is less than zero.
 */
export const Activity = Schema.Struct({
  /** The account. */
  accountId: Account.AccountId,
  /** The balance before the first of the days. */
  opening: Money.Money,
  /** The balance at the end of the last. */
  closing: Money.Money,
  /** One page of what was posted, by day. */
  entries: Schema.Array(Entry),
  /** Where the next page begins. */
  nextCursor: Schema.OptionFromNullOr(Page.Cursor),
});

/** What was posted to an account over some days. */
export type Activity = typeof Activity.Type;

/** Which of an account's activity is wanted. */
export const ActivityInput = Schema.Struct({
  /** The first day: the beginning unless given. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day: the end unless given. */
  to: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The most entries to give. */
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Page.maxLimit })),
  ),
  /** Where the page begins, from the one before. */
  cursor: Schema.optionalKey(Page.Cursor),
});

/** Which of an account's activity is wanted. */
export type ActivityInput = typeof ActivityInput.Type;
