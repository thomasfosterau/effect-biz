/**
 * The port that writes a payment batch as a file for a bank.
 *
 * Every country's banks take a layout of their own, so none is here: a host
 * gives the service, over the layout of a locale package or its own. Whom the
 * money comes from is the host's to know too, by the company.
 *
 * See {@link BankFiles} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as BizError from "../BizError.js";
import type * as CalendarDate from "../CalendarDate.js";
import type * as Currency from "../Currency.js";
import type * as Money from "../Money.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Payable from "./Payable.js";
import type * as PayeeAccount from "./PayeeAccount.js";

/** One payment to write. */
export interface Payment {
  /** Its id. */
  readonly id: Payable.PaymentId;
  /** What is paid. */
  readonly amount: Money.Money;
  /** Whom to pay, and into which account. */
  readonly payee: PayeeAccount.Details;
  /** What the payee knows each thing that is paid by, such as the numbers of their bills. */
  readonly references: ReadonlyArray<string>;
}

/** What a file is written of. It has bank details in it, so it is given `Redacted`. */
export interface Batch {
  /** The company that pays. */
  readonly companyId: Tenancy.CompanyId;
  /** The company's number for the batch. */
  readonly number: string;
  /** The day that the bank is to pay on. */
  readonly payOn: CalendarDate.CalendarDate;
  /** The currency of every payment. */
  readonly currency: Currency.CurrencyCode;
  /** What they come to. */
  readonly total: Money.Money;
  /** The payments, in the same order each time. */
  readonly payments: ReadonlyArray<Payment>;
}

/** A file for a bank. */
export const BankFile = Schema.Struct({
  /** What to call it. Put nothing of a payee in it. */
  name: Schema.NonEmptyString,
  /** Its media type: `"text/plain"`, say. */
  mediaType: Schema.NonEmptyString,
  /** What is in it. */
  content: Schema.RedactedFromValue(Schema.String),
});

/** A file for a bank. */
export type BankFile = typeof BankFile.Type;

/**
 * Writes the files of payment batches. What it can't write, such as an
 * account of a scheme that its layout has no place for, is a
 * `BusinessRuleViolation` that names the payment and not the account.
 *
 * @example
 * ```ts
 * import { Array, BigDecimal, Effect, Layer, Redacted } from "effect";
 * import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
 *
 * // A line for each payment: who, where and how much.
 * const layer = Layer.succeed(BankFiles.BankFiles, {
 *   write: (batch) => {
 *     const { number, payments } = Redacted.value(batch);
 *     const lines = Array.map(payments, ({ payee, amount }) =>
 *       [payee.holder, payee.account.value, BigDecimal.format(amount.amount)].join(";"),
 *     );
 *     return Effect.succeed({
 *       name: `${number}.txt`,
 *       mediaType: "text/plain",
 *       content: Redacted.make(lines.join("\r\n")),
 *     });
 *   },
 * });
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export class BankFiles extends Context.Service<
  BankFiles,
  {
    /** The file of a batch. Given the same batch, it writes the same file. */
    readonly write: (
      batch: Redacted.Redacted<Batch>,
    ) => Effect.Effect<BankFile, BizError.BusinessRuleViolation | BizError.Unavailable>;
  }
>()("@effect-biz/payables/BankFiles/BankFiles") {}

/** For a host that writes no files: a batch can't be exported (`payables.no-bank-files`). */
export const layerNone: Layer.Layer<BankFiles> = Layer.succeed(BankFiles, {
  write: () =>
    Effect.fail(
      new BizError.BusinessRuleViolation({
        code: "payables.no-bank-files",
        reason: "The host has no layout for bank files",
        details: Option.none(),
      }),
    ),
});
