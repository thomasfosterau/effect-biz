/**
 * How late what a company owes is: what each payee is owed as at a day, by
 * how many days it is past due.
 *
 * See {@link startsOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";

/** The last day of each band of lateness but the last, which has no end: 30, 60 and 90. */
export const Bands = Schema.NonEmptyArray(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })),
).check(
  Schema.isMaxLength(12),
  Schema.makeFilter(
    (days: ReadonlyArray<number>) =>
      Array.every(Array.zip(days, Array.drop(days, 1)), ([day, next]) => day < next),
    {
      identifier: "AgeingBands",
      title: "Ageing bands",
      description: "Numbers of days, each more than the one before",
      expected: "numbers of days, each more than the one before",
    },
  ),
);

/** The last day of each band of lateness but the last. */
export type Bands = typeof Bands.Type;

/** The bands unless others are asked for: up to 30 days, 60, 90, and later. */
export const standard: Bands = [30, 60, 90];

/** Which ageing is wanted. */
export const AgeingInput = Schema.Struct({
  /** The last day that counts: today, where the company is, unless given. */
  asAt: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The bands: {@link standard} unless given. */
  bands: Schema.optionalKey(Bands),
  /** The one payee that is asked about: all of them unless given. */
  payeeId: Schema.optionalKey(Party.PartyId),
});

/** Which ageing is wanted. */
export type AgeingInput = typeof AgeingInput.Type;

/** What a payee is owed in one currency. Credits are taken off, so an amount may be below zero. */
export const Row = Schema.Struct({
  /** Who is to be paid. */
  payeeId: Party.PartyId,
  /** The currency of its amounts. */
  currency: Currency.CurrencyCode,
  /** What is not past due: due on the day, or after it. */
  notDue: Money.Money,
  /** What is past due, in each band, and then what is later than all of them. */
  overdue: Schema.Array(Money.Money),
  /** All of it. */
  total: Money.Money,
});

/** What a payee is owed in one currency. */
export type Row = typeof Row.Type;

/** What a company owes as at a day, by payee and currency, and how late it is. */
export const Ageing = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The last day that counts. */
  asAt: CalendarDate.CalendarDate,
  /** The bands. */
  bands: Bands,
  /** Each payee with something outstanding. */
  rows: Schema.Array(Row),
});

/** What a company owes as at a day, and how late it is. */
export type Ageing = typeof Ageing.Type;

/**
 * The earliest due day in each part of an ageing but the last: first of what
 * is not past due, then of each band. What is due earlier than all of them
 * is in the last.
 *
 * @example
 * ```ts
 * import * as Ageing from "@thomasfosterau/effect-biz/payables/Ageing";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 *
 * const asAt = CalendarDate.CalendarDate.make("2026-07-31");
 * console.log(Ageing.startsOf(asAt, [30, 60])); // ["2026-07-31", "2026-07-01", "2026-06-01"]
 * ```
 */
export const startsOf = (
  asAt: CalendarDate.CalendarDate,
  bands: Bands,
): Array.NonEmptyReadonlyArray<CalendarDate.CalendarDate> => [
  asAt,
  ...Array.map(bands, (days) => CalendarDate.addDays(asAt, -days)),
];
