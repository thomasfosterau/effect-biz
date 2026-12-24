/**
 * Journals: what is entered in a company's general ledger, in lines whose
 * debits and credits are equal.
 *
 * A journal written by hand is a draft until it is posted. One that a module
 * records is posted at once. A posted journal never changes: another that is
 * its opposite takes it back.
 *
 * See {@link Journal} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as EntityRef from "../EntityRef.js";
import * as ExchangeRate from "../ExchangeRate.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Tenancy from "../Tenancy.js";
import * as Account from "./Account.js";

/** The entity kind of a journal in events, errors and policies. */
export const ENTITY = "Journal";

/** The kind of document that a company's `NumberSequence` numbers journals by, as they are posted. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("ledger.journal");

/** The most lines a journal has. */
export const maxLines = 1000;

/** A journal's id. */
export const JournalId = Id.make("JournalId");

/** A journal's id. */
export type JournalId = typeof JournalId.Type;

/** Where a journal is in its life. */
export const Status = Schema.Literals(["draft", "posted", "cancelled"]);

/** Where a journal is in its life. */
export type Status = typeof Status.Type;

/** Which side of an account a line is on. A debit adds to an asset or an expense, a credit to the rest. */
export const Side = Schema.Literals(["debit", "credit"]);

/** Which side of an account a line is on. */
export type Side = typeof Side.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** What tells one thing that a module records from another: `"invoice/0190…"`. */
export const Key = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)).annotate({
  identifier: "JournalKey",
  title: "Key",
  description: "What the journal records, as the module that records it names it",
});

/** What tells one thing that a module records from another. */
export type Key = typeof Key.Type;

/** An amount of zero or more. */
export const Amount = Money.Money.check(
  Schema.makeFilter(({ amount }: Money.Money) => !BigDecimal.isNegative(amount), {
    identifier: "JournalAmount",
    title: "Amount",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/** What a line came to in another currency, and the rate it was converted at. */
export const Original = Schema.Struct({
  /** The amount, in its own currency. */
  amount: Amount,
  /** The rate, as it was then. */
  rate: ExchangeRate.ExchangeRate,
});

/** What a line came to in another currency. */
export type Original = typeof Original.Type;

/** One line of a journal: an amount on one side of an account. */
export const Line = Schema.Struct({
  /** The account. */
  accountId: Account.AccountId,
  /** The side. */
  side: Side,
  /** How much, in the journal's currency. */
  amount: Amount,
  /** What it was in its own currency, when that is another. */
  original: Schema.OptionFromNullOr(Original),
  /** What there is to say about it. */
  memo: Schema.OptionFromNullOr(Text),
});

/** One line of a journal. */
export type Line = typeof Line.Type;

/**
 * An entry in a company's general ledger.
 *
 * @example
 * ```ts
 * import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
 *
 * console.log(Journal.documentType); // "ledger.journal"
 * ```
 */
export class Journal extends Schema.Class<Journal, { readonly brand: unique symbol }>(
  "@effect-biz/ledger/Journal/Journal",
)({
  /** Its id. */
  id: JournalId,
  /** The company whose ledger it is in. */
  companyId: Tenancy.CompanyId,
  /** Its number, once it is posted. */
  number: Schema.OptionFromNullOr(NumberSequence.DocumentNumber),
  /** Where it is in its life. */
  status: Status,
  /** The day it counts on, whenever it was entered. */
  date: CalendarDate.CalendarDate,
  /** What it is for. */
  description: Text,
  /** The company's base currency, which its lines are in. */
  currency: Currency.CurrencyCode,
  /** Its lines. */
  lines: Schema.Array(Line),
  /** The document that a module recorded it for. */
  source: Schema.OptionFromNullOr(EntityRef.EntityRef),
  /** What a module recorded it by. */
  key: Schema.OptionFromNullOr(Key),
  /** The journal that it takes back. */
  reversesId: Schema.OptionFromNullOr(JournalId),
  /** When it was posted. */
  postedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** One line of a journal, as a command gives it. */
export const LineInput = Schema.Struct({
  /** The account. */
  accountId: Account.AccountId,
  /** The side. */
  side: Side,
  /** How much, in the company's base currency or in another. */
  amount: Amount,
  /**
   * The rate to convert another currency at: that of the journal's day, from
   * the host's `ExchangeRates`, unless given.
   */
  rate: Schema.optionalKey(ExchangeRate.ExchangeRate),
  /**
   * What an amount in another currency comes to in the base currency, in place
   * of what the rate makes it: for the cent that rounding leaves over, or for
   * a gain or a loss, whose amount in the other currency is zero.
   */
  base: Schema.optionalKey(Amount),
  /** What there is to say about it. */
  memo: Schema.optionalKey(Text),
});

/** One line of a journal, as a command gives it. */
export type LineInput = typeof LineInput.Type;

const Lines = Schema.Array(LineInput).check(Schema.isMaxLength(maxLines));

/** A journal to write by hand. */
export const CreateInput = Schema.Struct({
  /** The day it counts on: today, where the company is, unless given. */
  date: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What it is for. */
  description: Text,
  /** Its lines. They need not balance until it is posted. */
  lines: Lines,
});

/** A journal to write by hand. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** The day it counts on. Lines that stay keep the rates they have. */
  date: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What it is for. */
  description: Schema.optionalKey(Text),
  /** Its lines, in place of those it has. */
  lines: Schema.optionalKey(Lines),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** How to take a posted journal back. */
export const ReverseInput = Schema.Struct({
  /** The day that counts on: today, where the company is, or the journal's if that is later, unless given. */
  date: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What it is for: what the journal was for unless given. */
  description: Schema.optionalKey(Text),
});

/** How to take a posted journal back. */
export type ReverseInput = typeof ReverseInput.Type;

/** What a module records in a company's ledger. */
export const RecordInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** What it records. The ledger has one journal for each key of a company. */
  key: Key,
  /** The document it is for. */
  source: Schema.optionalKey(EntityRef.EntityRef),
  /** The day it counts on. */
  date: CalendarDate.CalendarDate,
  /** What it is for. */
  description: Text,
  /** Its lines, which balance. */
  lines: Lines,
});

/** What a module records in a company's ledger. */
export type RecordInput = typeof RecordInput.Type;

/** What a module takes back of what it recorded. */
export const RetractInput = Schema.Struct({
  /** The company. */
  companyId: Tenancy.CompanyId,
  /** What it records by taking it back. */
  key: Key,
  /** The key of the journal to take back. */
  retracts: Key,
  /** The document it is for: that of the journal unless given. */
  source: Schema.optionalKey(EntityRef.EntityRef),
  /** The day it counts on. */
  date: CalendarDate.CalendarDate,
  /** What it is for: what the journal was for unless given. */
  description: Schema.optionalKey(Text),
});

/** What a module takes back of what it recorded. */
export type RetractInput = typeof RetractInput.Type;
