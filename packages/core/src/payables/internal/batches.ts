/** What a payment batch is made of, and what happens to it. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Currency from "../../Currency.js";
import * as ExchangeRate from "../../ExchangeRate.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import type * as ApprovalRequest from "../../workflow/ApprovalRequest.js";
import type * as BankFiles from "../BankFiles.js";
import type * as Payable from "../Payable.js";
import * as PaymentBatch from "../PaymentBatch.js";
import * as PaymentBatchEvent from "../PaymentBatchEvent.js";
import type * as PayeeAccount from "../PayeeAccount.js";
import { baseOf } from "./rules.js";

type Batch = PaymentBatch.PaymentBatch;

type Fields = Omit<ConstructorParameters<typeof PaymentBatch.PaymentBatch>[0], "status">;

const violation = (code: string, reason: string, details: Readonly<Record<string, string>> = {}) =>
  new BizError.BusinessRuleViolation({ code, reason, details: Option.some(details) });

const refuse = (isRefused: boolean, error: () => BizError.BusinessRuleViolation) =>
  isRefused ? Result.fail(error()) : Result.void;

const derived = (fields: Fields): Batch =>
  new PaymentBatch.PaymentBatch({ ...fields, status: PaymentBatch.statusOf(fields) });

const sumOf = (amounts: ReadonlyArray<Money.Money>, currency: Currency.CurrencyCode) =>
  Money.make(
    Array.reduce(amounts, BigDecimal.fromBigInt(0n), (sum, { amount }) =>
      BigDecimal.sum(sum, amount),
    ),
    currency,
  );

/** One payable that was chosen, as it is stored. */
export interface Picked {
  readonly payable: Payable.Payable;
  /** How much of it: all that is left when `None`. */
  readonly amount: Option.Option<Money.Money>;
}

/** Whether a batch may pay a payable: nothing else does, and nobody held it back. */
const isFree = ({ status, paying }: Payable.Payable, batchId: Payable.PaymentBatchId): boolean =>
  status === "open" ||
  (status === "paying" && Option.exists(paying, (each) => each.batchId === batchId));

/** What a batch pays of one payable. */
const itemOf = (
  { payable, amount }: Picked,
  batchId: Payable.PaymentBatchId,
): Result.Result<PaymentBatch.Item, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { id: payableId, status, kind, reference, outstanding, currency } = payable;
    yield* refuse(!isFree(payable, batchId), () =>
      violation("payables.not-payable", `A payable that is ${status} can't be paid by this batch`, {
        payableId,
        status,
      }),
    );
    const paid = Option.getOrElse(amount, () => outstanding);
    const isWrong =
      paid.currency !== currency ||
      !BigDecimal.isPositive(paid.amount) ||
      BigDecimal.isGreaterThan(paid.amount, outstanding.amount);
    yield* refuse(isWrong, () =>
      violation("payables.wrong-amount", "More than nothing and no more than is left is paid", {
        payableId,
      }),
    );
    yield* Money.toMinorUnits(paid);

    return { payableId, kind, amount: paid, base: Option.none(), reference };
  });

/** The account that a payee is paid into: the one that was chosen, or the only one there is. */
const accountFor = (
  payeeId: Payable.Payable["payeeId"],
  accounts: ReadonlyArray<PayeeAccount.PayeeAccount>,
  chosen: ReadonlyArray<PayeeAccount.PayeeAccountId>,
): Result.Result<PayeeAccount.PayeeAccountId, BizError.BusinessRuleViolation> => {
  const own = Array.filter(accounts, (each) => each.payeeId === payeeId);
  const named = Array.filter(own, ({ id }) => Array.contains(chosen, id));
  const [account, ...others] = Array.isReadonlyArrayNonEmpty(named) ? named : own;
  return account !== undefined && Array.isReadonlyArrayEmpty(others)
    ? Result.succeed(account.id)
    : Result.fail(
        violation(
          "payables.no-account",
          "A payee has to have one verified account in the currency, or one that is chosen",
          { payeeId },
        ),
      );
};

/** What a batch pays. */
export interface Paid {
  readonly currency: Currency.CurrencyCode;
  readonly payments: PaymentBatch.PaymentBatch["payments"];
  readonly total: Money.Money;
}

const byPayee = O.mapInput(O.String, ({ payable }: Picked): string => payable.payeeId);

/**
 * The payments of a batch: one for each payee, of all of theirs that were
 * picked. `accounts` are the verified ones of those payees in the currency.
 */
export const paymentsOf = (
  batchId: Payable.PaymentBatchId,
  picked: Array.NonEmptyReadonlyArray<Picked>,
  accounts: ReadonlyArray<PayeeAccount.PayeeAccount>,
  chosen: ReadonlyArray<PayeeAccount.PayeeAccountId>,
  paymentIds: Array.NonEmptyReadonlyArray<Payable.PaymentId>,
): Result.Result<Paid, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const { currency } = Array.headNonEmpty(picked).payable;
    yield* refuse(
      Array.some(picked, ({ payable }) => payable.currency !== currency),
      () => violation("payables.mixed-currencies", "A batch pays in one currency"),
    );
    const ids = Array.map(picked, ({ payable }) => payable.id);
    yield* refuse(Array.dedupe(ids).length !== ids.length, () =>
      violation("payables.paid-twice", "A batch pays a payable once"),
    );
    const groups = Array.groupWith(
      Array.sort(picked, byPayee),
      (left, right) => byPayee(left, right) === 0,
    );
    const payments = yield* Result.all(
      Array.map(Array.zip(groups, paymentIds), ([own, id]) =>
        Result.gen(function* () {
          const { payeeId } = Array.headNonEmpty(own).payable;
          const items = yield* Result.all(Array.map(own, (each) => itemOf(each, batchId)));
          const sumIn = (kind: Payable.Kind) =>
            sumOf(
              Array.map(
                Array.filter(items, (each) => each.kind === kind),
                (each) => each.amount,
              ),
              currency,
            ).amount;
          const amount = Money.make(BigDecimal.subtract(sumIn("owed"), sumIn("credit")), currency);
          yield* refuse(!BigDecimal.isPositive(amount.amount), () =>
            violation("payables.nothing-to-pay", "The credits take off all that is paid", {
              payeeId,
            }),
          );
          const payment: PaymentBatch.Payment = {
            id,
            payeeId,
            accountId: yield* accountFor(payeeId, accounts, chosen),
            items,
            amount,
            base: Option.none(),
            outcome: "pending",
            on: Option.none(),
            reason: Option.none(),
          };

          return payment;
        }),
      ),
    );

    return {
      currency,
      payments,
      total: sumOf(
        Array.map(payments, ({ amount }) => amount),
        currency,
      ),
    };
  });

/** Every item of every payment. */
export const itemsOf = ({
  payments,
}: Pick<Batch, "payments">): Array.NonEmptyReadonlyArray<PaymentBatch.Item> =>
  Array.flatMap(payments, ({ items }) => items);

const decided = (
  batch: Batch,
  changes: Partial<Fields>,
  eventOf: (next: Batch) => Happened,
): Decided<Batch> => {
  const next = derived({ ...fieldsOf(batch), ...changes });
  return { next, events: [eventOf(next)] };
};

/** A new batch. */
export const created = (
  fields: Pick<Fields, "id" | "companyId" | "number" | "payOn" | "audit"> & Paid,
): Decided<Batch> => {
  const next = derived({
    ...fields,
    rate: Option.none(),
    submission: Option.none(),
    approved: Option.none(),
    rejected: Option.none(),
    exported: Option.none(),
    completed: Option.none(),
    cancelled: Option.none(),
  });
  return {
    next,
    events: [happened(PaymentBatchEvent.Created, PaymentBatchEvent.payloadOf(next))],
  };
};

/** A draft after a change to it, or a batch that is one again. */
export const updated = (batch: Batch, changes: Partial<Fields>): Decided<Batch> =>
  decided(batch, changes, (next) =>
    happened(PaymentBatchEvent.Updated, PaymentBatchEvent.payloadOf(next)),
  );

/** A batch that may be exported. */
export const approved = (batch: Batch, { at, by }: Audit.Stamp): Decided<Batch> =>
  decided(
    batch,
    { submission: Option.none(), rejected: Option.none(), approved: Option.some({ at, by }) },
    (next) => happened(PaymentBatchEvent.Approved, PaymentBatchEvent.payloadOf(next)),
  );

/** A batch that waits for approval. */
export const submitted = (batch: Batch, submission: PaymentBatch.Submission) =>
  decided(batch, { rejected: Option.none(), submission: Option.some(submission) }, (next) =>
    happened(PaymentBatchEvent.Submitted, {
      ...PaymentBatchEvent.payloadOf(next),
      requestId: submission.requestId,
    }),
  );

/** How an approval ended. */
export interface Verdict {
  readonly requestId: ApprovalRequest.RequestId;
  readonly outcome: "approved" | "rejected" | "withdrawn";
}

/** A batch once an approval ended, if it waits for that one. */
export const ruled = (
  batch: Batch,
  { requestId, outcome }: Verdict,
  stamp: Audit.Stamp,
): Decided<Batch> => {
  if (!Option.exists(batch.submission, (each) => each.requestId === requestId)) {
    return { next: batch, events: [] };
  }
  const submission = Option.none();
  return Match.value(outcome).pipe(
    Match.when("approved", () => approved(batch, stamp)),
    Match.when("rejected", () =>
      decided(batch, { submission, rejected: Option.some(stamp) }, (next) =>
        happened(PaymentBatchEvent.Rejected, PaymentBatchEvent.payloadOf(next)),
      ),
    ),
    Match.when("withdrawn", () => updated(batch, { submission })),
    Match.exhaustive,
  );
};

/** A batch that was dropped. */
export const dropped = (batch: Batch, stamp: Audit.Stamp): Decided<Batch> =>
  decided(batch, { submission: Option.none(), cancelled: Option.some(stamp) }, (next) =>
    happened(PaymentBatchEvent.Cancelled, PaymentBatchEvent.payloadOf(next)),
  );

/** A batch whose file somebody was given. */
export const exported = (batch: Batch, stamp: Audit.Stamp): Decided<Batch> =>
  decided(batch, { exported: Option.orElse(batch.exported, () => Option.some(stamp)) }, (next) =>
    happened(PaymentBatchEvent.Exported, PaymentBatchEvent.payloadOf(next)),
  );

/** What a batch that is to be paid needs: its payables and its accounts, as they are stored now. */
export interface Needs {
  readonly payables: ReadonlyArray<Payable.Payable>;
  readonly accounts: ReadonlyArray<PayeeAccount.PayeeAccount>;
}

/** Refuses a batch that would pay something it should not by now, or into an account that it should not. */
export const checked = (
  batch: Batch,
  { payables, accounts }: Needs,
): Result.Result<void, BizError.BusinessRuleViolation> => {
  const isRight = ({ items, accountId }: PaymentBatch.Payment): boolean => {
    const own = Array.filter(payables, ({ id }) =>
      Array.some(items, ({ payableId }) => payableId === id),
    );
    return (
      own.length === items.length &&
      Array.every(own, (each) => each.status === "paying" && isFree(each, batch.id)) &&
      Array.some(
        accounts,
        ({ id, status, payeeId }) =>
          id === accountId &&
          status === "verified" &&
          Array.every(own, (each) => each.payeeId === payeeId),
      )
    );
  };
  return Option.match(
    Array.findFirst(batch.payments, (payment) => !isRight(payment)),
    {
      onNone: () => Result.void,
      onSome: ({ id, payeeId }) =>
        Result.fail(
          violation(
            "payables.batch-not-payable",
            "Something of the payment is held or owed no more, or its account is not verified",
            { paymentId: id, payeeId },
          ),
        ),
    },
  );
};

/** What the file of a batch is written of. `payees` are in the order of its payments. */
export const fileOf = (
  { companyId, number, payOn, currency, total, payments }: Batch,
  payees: ReadonlyArray<PayeeAccount.Details>,
): BankFiles.Batch => ({
  companyId,
  number,
  payOn,
  currency,
  total,
  payments: Array.zipWith(payments, payees, ({ id, amount, items }, payee) => ({
    id,
    amount,
    payee,
    references: Array.map(items, ({ reference }) => reference),
  })),
});

const unknownPayment = (paymentId: string) =>
  violation("payables.unknown-payment", "The batch has no such payment", { paymentId });

/** The rate that somebody says the bank gave, for a batch that is not in the company's own currency. */
export const rateOf = (
  { currency, payOn }: Pick<Batch, "currency" | "payOn">,
  { rate, on = payOn }: PaymentBatch.ConfirmInput,
  to: Currency.CurrencyCode,
): Result.Result<Option.Option<ExchangeRate.ExchangeRate>, BizError.BusinessRuleViolation> => {
  if (rate === undefined) return Result.succeed(Option.none());
  return currency === to
    ? Result.fail(
        violation("payables.rate-not-needed", "The batch is in the company's own currency"),
      )
    : Result.succeed(
        Option.some(
          new ExchangeRate.ExchangeRate({ from: currency, to, rate, on, source: "manual" }),
        ),
      );
};

/** What each payment cost in the company's base currency: together, what all of them come to in it. */
const costsOf = (
  amounts: ReadonlyArray<Money.Money>,
  rate: ExchangeRate.ExchangeRate,
): Result.Result<ReadonlyArray<Money.Money>, BizError.BusinessRuleViolation> =>
  Array.isReadonlyArrayNonEmpty(amounts)
    ? Result.flatMap(
        ExchangeRate.convert(sumOf(amounts, rate.from), rate, Money.halfEven(rate.to)),
        (cost) =>
          Money.allocate(
            cost,
            Array.map(amounts, ({ amount }) => amount),
            Money.halfEven(rate.to),
          ),
      )
    : Result.succeed([]);

/** What is known when a batch was paid: its payables as they are stored, and the rate. */
export interface PaidAt extends Pick<Needs, "payables"> {
  readonly rate: ExchangeRate.ExchangeRate;
}

/** An item with what it was of its payable's base amount. */
const paidItem =
  (payables: ReadonlyArray<Payable.Payable>) =>
  (item: PaymentBatch.Item): Result.Result<PaymentBatch.Item, BizError.BusinessRuleViolation> =>
    Option.match(
      Array.findFirst(payables, ({ id }) => id === item.payableId),
      {
        onNone: () => Result.succeed(item),
        onSome: (payable) =>
          Result.map(baseOf(payable, item.amount), (base) => ({
            ...item,
            base: Option.some(base),
          })),
      },
    );

/** A batch that the bank paid, but for the payments it rejected. */
export const completed = (
  batch: Batch,
  { rejected = [], on = batch.payOn }: PaymentBatch.ConfirmInput,
  { payables, rate }: PaidAt,
  stamp: Audit.Stamp,
): Result.Result<Decided<Batch>, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    const unknown = Array.findFirst(
      rejected,
      ({ paymentId }) => !Array.some(batch.payments, ({ id }) => id === paymentId),
    );
    if (Option.isSome(unknown)) yield* Result.fail(unknownPayment(unknown.value.paymentId));
    const refusalOf = ({ id }: PaymentBatch.Payment) =>
      Array.findFirst(rejected, ({ paymentId }) => paymentId === id);
    const paid = Array.filter(batch.payments, (payment) => Option.isNone(refusalOf(payment)));
    const amounts = Array.map(paid, ({ amount }) => amount);
    const costs = Array.zip(paid, yield* costsOf(amounts, rate));
    const payments = yield* Result.all(
      Array.map(batch.payments, (payment) =>
        Result.gen(function* () {
          const refusal = refusalOf(payment);
          const ended = { ...payment, on: Option.some(on) };
          if (Option.isSome(refusal)) {
            const reason = Option.fromUndefinedOr(refusal.value.reason);
            return { ...ended, outcome: "rejected" as const, reason };
          }

          return {
            ...ended,
            outcome: "paid" as const,
            items: yield* Result.all(Array.map(payment.items, paidItem(payables))),
            base: Option.map(
              Array.findFirst(costs, ([{ id }]) => id === payment.id),
              ([, cost]) => cost,
            ),
          };
        }),
      ),
    );

    return decided(
      batch,
      { payments, rate: Option.some(rate), completed: Option.some(stamp) },
      (next) =>
        happened(PaymentBatchEvent.Completed, {
          ...PaymentBatchEvent.payloadOf(next),
          on,
          paid: sumOf(amounts, batch.currency),
        }),
    );
  });

/** A batch when the money of one of its payments came back, and that payment as it was. */
export const returned = (
  batch: Batch,
  { paymentId, reason }: PaymentBatch.ReturnInput,
  on: CalendarDate.CalendarDate,
): Result.Result<
  { readonly payment: PaymentBatch.Payment; readonly decision: Decided<Batch> },
  BizError.BusinessRuleViolation
> =>
  Result.gen(function* () {
    const payment = yield* Result.fromOption(
      Array.findFirst(batch.payments, ({ id }) => id === paymentId),
      () => unknownPayment(paymentId),
    );
    yield* refuse(payment.outcome !== "paid", () =>
      violation("payables.payment-not-paid", "Only a payment that was made can come back", {
        paymentId,
        outcome: payment.outcome,
      }),
    );
    const payments = Array.map(batch.payments, (each): PaymentBatch.Payment =>
      each.id === paymentId
        ? {
            ...each,
            outcome: "returned",
            on: Option.some(on),
            reason: Option.fromUndefinedOr(reason),
          }
        : each,
    );

    return {
      payment,
      decision: decided(batch, { payments }, (next) =>
        happened(PaymentBatchEvent.PaymentReturned, {
          ...PaymentBatchEvent.payloadOf(next),
          paymentId,
          payeeId: payment.payeeId,
          on,
          amount: payment.amount,
        }),
      ),
    };
  });
