/**
 * The file that Australian banks take payments by: direct entry, whose files
 * are called ABA or Cemtext. It fills the payables port that writes a batch as
 * a file, for suppliers and staff alike.
 *
 * It has lines of 120 places: one of who pays, one for each payment, and one
 * of what they come to. The layout is that of
 * [NAB](https://www.nab.com.au/content/dam/nab/documents/guides/banking/nab-connect-australian-direct-entry-payments-and-dishonour-report.pdf)
 * and [BOQ](https://boq.com.au/content/dam/boq/files/help-and-support/internet-and-apps/direct-entry-file-specification.pdf),
 * which every bank shares but for what {@link Payer} asks.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigInt from "effect/BigInt";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as BizError from "../BizError.js";
import type * as Identifier from "../Identifier.js";
import * as Money from "../Money.js";
import * as BankFiles from "../payables/BankFiles.js";
import type * as Tenancy from "../Tenancy.js";
import * as Identifiers from "./Identifiers.js";

/** What a bank leaves out of the characters that the layout has. */
const UNWRITABLE = /[^\w &'()*+\-./$!%#=:?[\]^@,]/g;

const textOf = (most: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(most),
    Schema.isPattern(/^[\w &'()*+\-./$!%#=:?[\]^@,]*$/),
  );

/** What a payment is to the bank: pay, or anything else. */
export const Kind = Schema.Literals(["credit", "pay"]);

/** What a payment is to the bank: pay, or anything else. */
export type Kind = typeof Kind.Type;

const TRANSACTION_CODES: Record<Kind, string> = { credit: "50", pay: "53" };

/** Whom the money comes from, as their bank has them for direct entry. */
export const Payer = Schema.Struct({
  /** The bank's abbreviation, which it gives you: `"NAB"`, say. */
  institution: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/)),
  /** The six digits that the bank gives you for direct entry (the User ID, or APCA number). */
  userId: Schema.String.check(Schema.isPattern(/^\d{6}$/)),
  /** The name that goes with it. */
  name: textOf(26),
  /** What payees see that the payment is from. */
  remitter: textOf(16),
  /** The branch of the account that pays. */
  bsb: Identifiers.Bsb,
  /** The account that pays, and that a payment which fails comes back to. */
  account: Identifiers.BankAccount,
  /** What the payments are, in 12 characters: `"PAYMENTS"` unless given. */
  description: Schema.optionalKey(textOf(12)),
  /** What the payments are to the bank: `"credit"` unless given. */
  kind: Schema.optionalKey(Kind),
  /** Whether the file also takes the total from the account that pays. Some banks refuse a file with that, and others one without: ask yours. */
  isSelfBalanced: Schema.Boolean,
});

/** Whom the money comes from, as their bank has them for direct entry. */
export type Payer = typeof Payer.Type;

/** The largest amount that ten places hold, in cents. */
const MOST = 9_999_999_999n;

/** The most payments that the six places of the count hold, with one to spare for the total. */
const MOST_PAYMENTS = 999_998;

const refuse = (code: string, reason: string, paymentId: Option.Option<string> = Option.none()) =>
  new BizError.BusinessRuleViolation({
    code,
    reason,
    details: Option.map(paymentId, (id) => ({ paymentId: id })),
  });

/** Text as the layout has it: letters without their accents, and a full stop for what it has no place for. */
const plain = (text: string): string =>
  text
    .normalize("NFKD")
    .replaceAll(/\p{Mark}/gu, "")
    .replaceAll(/[\u2018\u2019]/g, "'")
    .replaceAll(/[\u2010-\u2015]/g, "-")
    .replaceAll(/\s+/g, " ")
    .replaceAll(UNWRITABLE, ".")
    .trim();

const left = (text: string, places: number): string =>
  String.padEnd(places)(String.takeLeft(text, places));
const right = (text: string, places: number): string => String.padStart(places)(text);
const digits = (value: bigint | number, places: number): string =>
  String.padStart(places, "0")(value.toString());
const blank = (places: number): string => " ".repeat(places);
const branch = (bsb: string): string => `${bsb.slice(0, 3)}-${bsb.slice(3)}`;

/** A reference as the layout wants it: no zeros, hyphens or the like before it. */
const bare = (text: string): string => plain(text).replace(/^[^A-Za-z1-9]+/, "");

/** What the payee's statement says: every reference if they fit, or the batch's number. */
const referenceOf = (references: ReadonlyArray<string>, number: string): string => {
  const all = bare(references.join(" "));
  return String.isNonEmpty(all) && all.length <= 18 ? all : bare(number);
};

interface Line {
  readonly bsb: string;
  readonly account: string;
  readonly code: string;
  readonly cents: bigint;
  readonly holder: string;
  readonly reference: string;
}

const lineOf = (payer: Payer, { bsb, account, code, cents, holder, reference }: Line): string =>
  [
    "1",
    branch(bsb),
    right(account, 9),
    " ",
    code,
    digits(cents, 10),
    left(holder, 32),
    left(reference, 18),
    branch(payer.bsb),
    right(payer.account, 9),
    left(payer.remitter, 16),
    digits(0, 8),
  ].join("");

const numberIn = (scheme: string, identifier: Option.Option<Identifier.Identifier>) =>
  Option.map(
    Option.filter(identifier, (each) => each.scheme === scheme),
    ({ value }) => value,
  );

const isBsb = Schema.is(Identifiers.Bsb);
const isBankAccount = Schema.is(Identifiers.BankAccount);

/** What a payment is a line of, or why it can be none. No account or name is in the reason. */
const payment = Effect.fnUntraced(function* (
  { kind = "credit" }: Payer,
  number: string,
  { id, amount, payee, references }: BankFiles.Payment,
) {
  const of = Option.some(id);
  const bsb = Option.filter(numberIn("AU.BSB", payee.bank), isBsb);
  const account = Option.filter(
    numberIn("AU.BANK-ACCOUNT", Option.some(payee.account)),
    isBankAccount,
  );
  if (Option.isNone(bsb) || Option.isNone(account))
    return yield* refuse(
      "au.not-a-bsb-account",
      "Only a BSB and an account number can be paid",
      of,
    );

  const cents = yield* Effect.mapError(Effect.fromResult(Money.toMinorUnits(amount)), () =>
    refuse("au.amount-not-payable", "A payment is a whole number of cents", of),
  );
  if (cents <= 0n || cents > MOST)
    return yield* refuse("au.amount-not-payable", "A payment is from $0.01 to $99,999,999.99", of);

  const holder = plain(payee.holder);
  if (!/[A-Za-z0-9]/.test(holder))
    return yield* refuse(
      "au.holder-not-writable",
      "The account's name has no letter that a bank file can hold",
      of,
    );

  return {
    bsb: bsb.value,
    account: account.value,
    code: TRANSACTION_CODES[kind],
    cents,
    holder,
    reference: referenceOf(references, number),
  } satisfies Line;
});

/**
 * A batch as a direct entry file. The same batch and payer always give the
 * same file.
 *
 * A name that is too long is cut, and a character that the layout doesn't
 * have becomes a full stop. What can't be paid this way is refused, by the
 * payment's id: another currency than dollars, an account that is not under
 * `AU.BSB` and `AU.BANK-ACCOUNT`, or an amount that ten places don't hold.
 */
export const write = Effect.fn("DirectEntry.write")(function* (
  payer: Payer,
  batch: Redacted.Redacted<BankFiles.Batch>,
): Effect.fn.Return<BankFiles.BankFile, BizError.BusinessRuleViolation> {
  const { number, payOn, currency, payments } = Redacted.value(batch);
  if (currency !== "AUD")
    return yield* refuse("au.not-in-dollars", "Direct entry pays Australian dollars alone");
  if (payments.length > MOST_PAYMENTS)
    return yield* refuse("au.too-many-payments", `A file holds ${MOST_PAYMENTS} payments`);

  const credits = yield* Effect.forEach(payments, (each) => payment(payer, number, each), {
    concurrency: 1,
  });
  const total = BigInt.sumAll(Array.map(credits, ({ cents }) => cents));
  if (total > MOST)
    return yield* refuse("au.total-not-payable", "A file pays $99,999,999.99 at most");

  const debits: ReadonlyArray<Line> = payer.isSelfBalanced
    ? [
        {
          bsb: payer.bsb,
          account: payer.account,
          code: "13",
          cents: total,
          holder: payer.name,
          reference: referenceOf([], number),
        },
      ]
    : [];
  const lines = [...credits, ...debits];
  const taken = payer.isSelfBalanced ? total : 0n;
  const [year, month, day] = payOn.split("-");

  const first = [
    "0",
    blank(17),
    "01",
    payer.institution,
    blank(7),
    left(payer.name, 26),
    payer.userId,
    left(payer.description ?? "PAYMENTS", 12),
    `${day}${month}${String.takeRight(year ?? "", 2)}`,
    blank(40),
  ].join("");
  const last = [
    "7999-999",
    blank(12),
    digits(total - taken, 10),
    digits(total, 10),
    digits(taken, 10),
    blank(24),
    digits(lines.length, 6),
    blank(40),
  ].join("");

  return {
    name: `${number.replaceAll(/[^\w-]+/g, "-")}.aba`,
    mediaType: "text/plain",
    content: Redacted.make(
      [first, ...Array.map(lines, (line) => lineOf(payer, line)), last].join("\r\n"),
    ),
  };
});

/**
 * Writes payment batches as direct entry files. Give it who pays for each
 * company; fail with a `BusinessRuleViolation` for one that doesn't pay so.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as DirectEntry from "@thomasfosterau/effect-biz/au/DirectEntry";
 * import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";
 *
 * const payer = DirectEntry.Payer.make({
 *   institution: "NAB",
 *   userId: "000000",
 *   name: "Example Pty Ltd",
 *   remitter: "Example",
 *   bsb: Identifiers.Bsb.make("000001"),
 *   account: Identifiers.BankAccount.make("000123456"),
 *   isSelfBalanced: true,
 * });
 * const layer = DirectEntry.layer(() => Effect.succeed(payer));
 *
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const layer = (
  payerOf: (
    companyId: Tenancy.CompanyId,
  ) => Effect.Effect<Payer, BizError.BusinessRuleViolation | BizError.Unavailable>,
): Layer.Layer<BankFiles.BankFiles> =>
  Layer.succeed(BankFiles.BankFiles, {
    write: (batch) =>
      Effect.flatMap(payerOf(Redacted.value(batch).companyId), (payer) => write(payer, batch)),
  });
