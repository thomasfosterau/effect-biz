/**
 * How late what customers owe a company is: what each owes as at a day, by
 * how many days it is past due, and what credit they have that is not set
 * against any of it yet.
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
 * import * as Ageing from "@thomasfosterau/effect-biz/receivables/Ageing";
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
  /** The one customer that is asked about: all of them unless given. */
  customerId: Schema.optionalKey(Party.PartyId),
});

/** Which ageing is wanted. */
export type AgeingInput = typeof AgeingInput.Type;

/** What a customer owes in one currency. */
export const Row = Schema.Struct({
  /** Who owes it. */
  customerId: Party.PartyId,
  /** The currency of its amounts. */
  currency: Currency.CurrencyCode,
  /** What is not past due: due on the day, or after it. */
  notDue: Money.Money,
  /** What is past due, in each band, and then what is later than all of them. */
  overdue: Schema.Array(Money.Money),
  /** The customer's credit that is not set against anything. */
  credit: Money.Money,
  /** All that is owed, less the credit: below zero where that is more. */
  total: Money.Money,
});

/** What a customer owes in one currency. */
export type Row = typeof Row.Type;

/** What customers owe a company as at a day, by customer and currency, and how late it is. */
export const Ageing = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The last day that counts. */
  asAt: CalendarDate.CalendarDate,
  /** The bands. */
  bands: AgeingBands.AgeingBands,
  /** Each customer with something outstanding. */
  rows: Schema.Array(Row),
});

/** What customers owe a company as at a day, and how late it is. */
export type Ageing = typeof Ageing.Type;
