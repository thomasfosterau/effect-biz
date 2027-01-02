/**
 * A payee's account: the bank account that a company pays somebody into.
 *
 * The numbers are {@link Details}, which are only ever held `Redacted`, and
 * {@link PayeeAccount} does not have them: it says which account it is by the
 * {@link endingOf} its number. An account never changes. A payee who moves
 * banks gets another one, and the old one is retired.
 *
 * Its status follows from the rest of it ({@link statusOf}):
 *
 * | Status | Meaning |
 * | --- | --- |
 * | `unverified` | nobody else has checked it yet, so nothing is paid into it |
 * | `verified` | it may be paid into |
 * | `retired` | it is not to be paid into any more |
 *
 * See {@link endingOf} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Audit from "../Audit.js";
import * as Currency from "../Currency.js";
import * as Id from "../Id.js";
import * as Identifier from "../Identifier.js";
import * as Party from "../party/Party.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a payee's account is: what errors, events and policies name. */
export const ENTITY = "PayeeAccount";

/** The id of a payee's account. */
export const PayeeAccountId = Id.make("PayeeAccountId");

/** The id of a payee's account. */
export type PayeeAccountId = typeof PayeeAccountId.Type;

/** Where an account is in its life. */
export const Status = Schema.Literals(["unverified", "verified", "retired"]);

/** Where an account is in its life. */
export type Status = typeof Status.Type;

const details = {
  /** The name that the account is held in. */
  holder: Schema.Trimmed.check(Schema.isNonEmpty()).pipe(PersonalData.annotate("financial")),
  /** The account itself, under a scheme that the host's locales check: `"IBAN"`, say. */
  account: Identifier.Identifier.pipe(PersonalData.annotate("financial")),
};

/** What a payment into an account needs. Hold it in a `Redacted` at all times. */
export const Details = Schema.Struct({
  ...details,
  /** The bank or its branch, where the account's own number does not say. */
  bank: Schema.OptionFromNullOr(Identifier.Identifier),
});

/** What a payment into an account needs. */
export type Details = typeof Details.Type;

/** The {@link Details} as they are given for a new account. */
export const DetailsInput = Schema.Struct({
  ...details,
  /** The bank or its branch, where the account's own number does not say. */
  bank: Schema.optionalKey(Identifier.Identifier),
});

/** The {@link Details} as they are given for a new account. */
export type DetailsInput = typeof DetailsInput.Type;

/** What a new account is made of. */
export const AddInput = Schema.Struct({
  /** Whose it is. */
  payeeId: Party.PartyId,
  /** The currency it is paid in. */
  currency: Currency.CurrencyCode,
  /** What a payment into it needs. */
  details: Schema.RedactedFromValue(DetailsInput),
});

/** What a new account is made of. */
export type AddInput = typeof AddInput.Type;

/** When something was done, and by whom. */
export const Mark = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
});

/** When something was done, and by whom. */
export type Mark = typeof Mark.Type;

/** A bank account of a payee, without its numbers. */
export class PayeeAccount extends Schema.Class<PayeeAccount, { readonly brand: unique symbol }>(
  "@effect-biz/payables/PayeeAccount/PayeeAccount",
)({
  /** Its id. */
  id: PayeeAccountId,
  /** The company that pays into it. */
  companyId: Tenancy.CompanyId,
  /** Whose it is. */
  payeeId: Party.PartyId,
  /** The currency it is paid in. */
  currency: Currency.CurrencyCode,
  /** The scheme that the account's number is under. */
  scheme: Schema.NonEmptyString,
  /** How its number ends, to tell it from the payee's others. */
  ending: Schema.String.pipe(PersonalData.annotate("financial")),
  /** Where it is in its life. */
  status: Status,
  /** That somebody checked that it is the payee's. */
  verified: Schema.OptionFromNullOr(Mark),
  /** That it is not to be paid into any more. */
  retired: Schema.OptionFromNullOr(Mark),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * How an account's number ends: its last four characters, or fewer of a short
 * one, so that most of it is never shown.
 *
 * @example
 * ```ts
 * import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
 *
 * console.log(PayeeAccount.endingOf("XX00123456789012")); // "9012"
 * console.log(PayeeAccount.endingOf("123456")); // "56"
 * ```
 */
export const endingOf = (number: string): string =>
  String.takeRight(number, Math.min(4, Math.floor(number.length / 3)));

/** What an account's status is, given the rest of it. */
export const statusOf = ({
  verified,
  retired,
}: Pick<PayeeAccount, "verified" | "retired">): Status => {
  if (Option.isSome(retired)) return "retired";
  return Option.isSome(verified) ? "verified" : "unverified";
};

/** Which accounts to find: those that meet every condition given. */
export type PayeeAccountQuery = Query.Query<PayeeAccount>;
