/**
 * A customer's statement: what they owed a company at the start of a period,
 * each document and payment in it, and what they owed at the end.
 *
 * See {@link StatementInput} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as EntityRef from "../EntityRef.js";
import * as Money from "../Money.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";
import * as Receivable from "./Receivable.js";

/**
 * Which statement is wanted.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import type * as Statement from "@thomasfosterau/effect-biz/receivables/Statement";
 *
 * const july: Statement.StatementInput = {
 *   customerId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
 *   from: CalendarDate.CalendarDate.make("2026-07-01"),
 *   to: CalendarDate.CalendarDate.make("2026-07-31"),
 * };
 * console.log(july.to); // "2026-07-31"
 * ```
 */
export const StatementInput = Schema.Struct({
  /** Whose it is. */
  customerId: Party.PartyId,
  /** The first day of it: what is before is in the opening balance. */
  from: CalendarDate.CalendarDate,
  /** The last day of it: today, where the company is, unless given. */
  to: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Which statement is wanted. */
export type StatementInput = typeof StatementInput.Type;

/** A document or a payment on a statement, or the taking back of one. */
export const Line = Schema.Struct({
  /** The day it counts from. */
  on: CalendarDate.CalendarDate,
  /** The invoice, credit note, payment or refund. */
  document: EntityRef.EntityRef,
  /** Its number. */
  number: Receivable.Text,
  /** Whether this takes it back: it was voided. */
  isTakenBack: Schema.Boolean,
  /** What it changed: above zero when the customer owes more, and below when less. */
  amount: Money.Money,
  /** What they owed after it. */
  balance: Money.Money,
});

/** A document or a payment on a statement. */
export type Line = typeof Line.Type;

/** A customer's account in one currency. A balance below zero is what the company owes them. */
export const Account = Schema.Struct({
  /** The currency of its amounts. */
  currency: Currency.CurrencyCode,
  /** What the customer owed before the first day. */
  opening: Money.Money,
  /** What happened, by day. */
  lines: Schema.Array(Line),
  /** What they owed at the end of the last day. */
  closing: Money.Money,
});

/** A customer's account in one currency. */
export type Account = typeof Account.Type;

/** A customer's statement. */
export const Statement = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** The customer. */
  customerId: Party.PartyId,
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last. */
  to: CalendarDate.CalendarDate,
  /** An account for each currency that something was owed or happened in. */
  accounts: Schema.Array(Account),
});

/** A customer's statement. */
export type Statement = typeof Statement.Type;
