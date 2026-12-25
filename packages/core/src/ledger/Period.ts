/**
 * Periods: the months of a company's fiscal years, and which of them still
 * take postings.
 *
 * They close in order, so what is closed is every day up to one, and what is
 * locked is every day up to another, at most as late. {@link Books} is those
 * two days, with what the company chose. A {@link Year} and its periods come
 * from the company's `fiscalYearStart`.
 *
 * See {@link Books} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as EntityRef from "../EntityRef.js";
import * as Revision from "../Revision.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";
import * as Journal from "./Journal.js";

/** The entity kind of a company's books in events, errors and policies: by the company's id. */
export const ENTITY = "LedgerBooks";

/** The entity kind of a fiscal year, which is what closes with a journal: by its last day. */
export const YEAR = "FiscalYear";

/** A day that a year with its periods can be worked out for. */
export const Day = CalendarDate.CalendarDate.check(
  Schema.makeFilter((day: string) => day >= "1000-01-01" && day <= "9998-12-31", {
    identifier: "LedgerDay",
    title: "Day",
    description: "A day from the year 1000 to 9998",
    expected: "a day from the year 1000 to 9998",
  }),
);

/** Whether a period takes postings: from everybody, from those who may post to a closed one, or from nobody. */
export const Status = Schema.Literals(["open", "closed", "locked"]);

/** Whether a period takes postings. */
export type Status = typeof Status.Type;

/** What becomes of what a module posts late: it goes to the first open day, or is refused. */
export const LatePostings = Schema.Literals(["next-open", "refuse"]);

/** What becomes of what a module posts late. */
export type LatePostings = typeof LatePostings.Type;

/** A fiscal year that was closed. */
export const ClosedYear = Schema.Struct({
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** The journal that took its income and expense to retained earnings, if there was any. */
  closingJournalId: Schema.OptionFromNullOr(Journal.JournalId),
});

/** A fiscal year that was closed. */
export type ClosedYear = typeof ClosedYear.Type;

/**
 * What of a company's ledger is closed, and what it chose.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Period from "@thomasfosterau/effect-biz/ledger/Period";
 *
 * console.log(Schema.is(Period.Status)("locked")); // true
 * ```
 */
export class Books extends Schema.Class<Books, { readonly brand: unique symbol }>(
  "@effect-biz/ledger/Period/Books",
)({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The last day that is closed; nothing is when `None`. */
  closedTo: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** The last day that is locked, which is closed too; nothing is when `None`. */
  lockedTo: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What becomes of what a module posts late. */
  latePostings: LatePostings,
  /** The equity account that closing a year takes its profit or loss to. */
  retainedEarningsId: Schema.OptionFromNullOr(Account.AccountId),
  /** The years that were closed, one after another. */
  closedYears: Schema.Array(ClosedYear),
  /** The state it was read at, if the provider compares them. */
  revision: Schema.OptionFromNullOr(Revision.Revision),
}) {}

/** A month of a fiscal year. */
export const Period = Schema.Struct({
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** Whether it takes postings. */
  status: Status,
});

/** A month of a fiscal year. */
export type Period = typeof Period.Type;

/** A fiscal year with its periods. */
export const Year = Schema.Struct({
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** Whether it was closed: its income and expense went to retained earnings. */
  isClosed: Schema.Boolean,
  /** Its periods, in order: twelve, or fewer in a year that the company changed its start in. */
  periods: Schema.Array(Period),
});

/** A fiscal year with its periods. */
export type Year = typeof Year.Type;

/** Something that happened, which a module is still to post. */
export const Waiting = Schema.Struct({
  /** The subscriber that posts it. */
  subscriber: Schema.NonEmptyString,
  /** The type of the event. */
  event: Schema.NonEmptyString,
  /** The document it happened to. */
  source: EntityRef.EntityRef,
  /** The day it counts on, if that can be told. */
  date: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Whether posting it was given up on, until somebody sends it again. */
  isDeadLettered: Schema.Boolean,
});

/** Something that happened, which a module is still to post. */
export type Waiting = typeof Waiting.Type;

/** Which year to read. */
export const YearInput = Schema.Struct({
  /** A day in it: today, where the company is, unless given. */
  on: Schema.optionalKey(Day),
});

/** Which year to read. */
export type YearInput = typeof YearInput.Type;

/** What a company chooses; what is left out stays. */
export const ConfigureInput = Schema.Struct({
  /** What becomes of what a module posts late: it goes to the first open day until this is set. */
  latePostings: Schema.optionalKey(LatePostings),
  /** The equity account that closing a year takes its profit or loss to. */
  retainedEarningsId: Schema.optionalKey(Account.AccountId),
});

/** What a company chooses. */
export type ConfigureInput = typeof ConfigureInput.Type;

/** Which periods to close or to lock. */
export const UpToInput = Schema.Struct({
  /** The last day of the last of them. */
  to: Day,
});

/** Which periods to close or to lock. */
export type UpToInput = typeof UpToInput.Type;

/** Which periods to reopen or to unlock. */
export const OnwardInput = Schema.Struct({
  /** The first day of the first of them. */
  from: Day,
});

/** Which periods to reopen or to unlock. */
export type OnwardInput = typeof OnwardInput.Type;

/** Which year to close or to reopen. */
export const EndsOnInput = Schema.Struct({
  /** Its last day. */
  endsOn: Day,
});

/** Which year to close or to reopen. */
export type EndsOnInput = typeof EndsOnInput.Type;
