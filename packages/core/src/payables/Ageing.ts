/**
 * How late what a company owes is: what each payee is owed as at a day, by
 * how many days it is past due.
 *
 * See {@link AgeingInput} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AgeingBands from "../AgeingBands.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";

/**
 * Which ageing is wanted.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Ageing from "@thomasfosterau/effect-biz/payables/Ageing";
 *
 * const isInput = Schema.is(Schema.toEncoded(Ageing.AgeingInput));
 * console.log(isInput({ asAt: "2026-07-31", bands: [30, 60] })); // true
 * console.log(isInput({ bands: [60, 30] })); // false
 * ```
 */
export const AgeingInput = Schema.Struct({
  /** The last day that counts: today, where the company is, unless given. */
  asAt: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The bands: `AgeingBands.standard` unless given. */
  bands: Schema.optionalKey(AgeingBands.AgeingBands),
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
  bands: AgeingBands.AgeingBands,
  /** Each payee with something outstanding. */
  rows: Schema.Array(Row),
});

/** What a company owes as at a day, and how late it is. */
export type Ageing = typeof Ageing.Type;
