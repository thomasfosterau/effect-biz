/**
 * Payments in the general ledger: a subscriber that records a journal of each
 * payment that the bank made, and takes it back when its money comes back.
 *
 * A payment's journal debits what was owed, for what the payables came to at
 * the rates of their documents, and credits the bank for what it cost on the
 * day. What the exchange rate made of it in between is a gain or a loss. The
 * accounts are those that the company's `AccountMappings` gives for these
 * purposes:
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | what the host says, such as `bills.payable` | what a payment takes off what was owed |
 * | `payables.bank` | what leaves the bank |
 * | `exchange.gain`, `exchange.loss` | the difference, as `ledger/ExchangeAccounts` says |
 *
 * See {@link postPayments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as BizError from "../BizError.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as ExchangeAccounts from "../ledger/ExchangeAccounts.js";
import * as JournalLines from "../ledger/JournalLines.js";
import * as JournalRecorder from "../ledger/JournalRecorder.js";
import * as WaitingPostings from "../ledger/WaitingPostings.js";
import * as Money from "../Money.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as Payable from "./Payable.js";
import * as Payables from "./Payables.js";
import * as PaymentBatch from "./PaymentBatch.js";
import * as PaymentBatches from "./PaymentBatches.js";
import * as PaymentBatchEvent from "./PaymentBatchEvent.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "payables";

/** What payments post to accounts for, beside what was owed and exchange differences. */
export const purposes = {
  /** What leaves the bank. */
  bank: AccountMapping.Purpose.make(`${MODULE}.bank`),
} as const;

/** What payments need accounts for, for the host's `PostingNeeds.layer`, beside `ExchangeAccounts.needs`. */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: MODULE, purpose: purposes.bank, kinds: ["asset", "liability"], isOptional: false },
];

/** The subscriber's name, and that of the system principal it posts as. */
export const NAME = "payables.post-payments";

/**
 * What the payables of each kind of document were posted to, by its
 * `entityKind`: `bills/LedgerLink`'s `purposes.payable` for a `Bill`.
 */
export type OwedTo = Readonly<Record<string, AccountMapping.Purpose>>;

/** The kind of document that something is owed for: that of a payable which puts another right is the other's. */
const documentOf = ({
  entityKind,
  entityId,
}: Payable.Payable): Effect.Effect<
  string,
  Effect.Error<ReturnType<Payables.Service["get"]>>,
  Payables.Payables | Effect.Services<ReturnType<Payables.Service["get"]>>
> =>
  entityKind === Payable.ENTITY
    ? Effect.flatMap(
        Payables.Payables.use((payables) => payables.get(Payable.PayableId.make(entityId))),
        documentOf,
      )
    : Effect.succeed(entityKind);

const negated = ({ amount, currency }: Money.Money) =>
  Money.make(BigDecimal.negate(amount), currency);

/** What an item takes off what was owed: a debit, or less than nothing for a credit. */
const owedOf = (owedTo: OwedTo) =>
  Effect.fnUntraced(function* ({ payableId, kind, amount, base }: PaymentBatch.Item) {
    const payable = yield* Payables.Payables.use((payables) => payables.get(payableId));
    const documentType = yield* documentOf(payable);
    const purpose = yield* Effect.fromOption(
      Record.get(owedTo, documentType),
      () =>
        new BizError.BusinessRuleViolation({
          code: "payables.no-purpose",
          reason: `Nothing says what is owed for a ${documentType} was posted to`,
          details: Option.some({ documentType }),
        }),
    );
    const signed = (money: Money.Money) => (kind === "owed" ? money : negated(money));

    return Option.map(base, (share) => ({
      purpose,
      facts: {
        documentType,
        ...AccountMapping.factOf("partyCategory", payable.accountCategory),
      },
      amount: signed(share),
      original: signed(amount),
    }));
  });

/** The sides of a payment that was made, which add up to nothing. */
const partsOf = Effect.fnUntraced(function* (
  owedTo: OwedTo,
  { amount, base, items }: PaymentBatch.Payment,
  { rate }: PaymentBatch.PaymentBatch,
) {
  if (Option.isNone(base) || Option.isNone(rate)) return [];
  const { currency } = base.value;
  const owed = Array.getSomes(yield* Effect.forEach(items, owedOf(owedTo), { concurrency: 1 }));
  const taken = BigDecimal.sumAll(Array.map(owed, (each) => each.amount.amount));
  const gained = Money.make(BigDecimal.subtract(taken, base.value.amount), currency);
  const inBoth = (original: Money.Money) =>
    rate.value.from !== rate.value.to && { original: { amount: original, rate: rate.value } };

  return [
    ...Array.map(owed, ({ original, ...part }) => ({ ...part, ...inBoth(original) })),
    {
      purpose: purposes.bank,
      facts: { documentType: PaymentBatch.ENTITY },
      amount: negated(base.value),
      ...inBoth(negated(amount)),
    },
    ExchangeAccounts.partOf(gained),
  ];
});

const keyOf = (id: Payable.PaymentId) => `payables.payment/${id}`;

const sourceOf = (id: Payable.PaymentBatchId) => ({
  entityKind: PaymentBatch.ENTITY,
  entityId: id,
});

/**
 * Records a journal of each payment of a batch on the day that the bank made
 * it, and takes it back on the day that its money came back. `owedTo` says
 * what the payables of each kind of document were posted to.
 *
 * It posts as the system principal {@link NAME}, which the host's policies
 * let do `payment-batch:read`, `payable:read`, `account-mapping:read` and
 * `journal:record`. A purpose with no account fails it
 * (`ledger.account-mapping-missing`), and so does a document that `owedTo`
 * does not name (`payables.no-purpose`): put it right, and have the outbox
 * deliver the event again.
 *
 * @example
 * ```ts
 * import * as Array from "effect/Array";
 * import * as Effect from "effect/Effect";
 * import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
 * import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   BillLedgerLink.postBills,
 *   LedgerLink.postPayments({ Bill: BillLedgerLink.purposes.payable }),
 * ]);
 *
 * // No period closes while one of its events waits.
 * export const waiting = WaitingPostings.layer([LedgerLink.poster]);
 *
 * // `AccountMappings.readiness` says what has no account yet.
 * export const posting = PostingNeeds.layer(
 *   Array.flatten([BillLedgerLink.needs, LedgerLink.needs, ExchangeAccounts.needs]),
 * );
 * ```
 */
export const postPayments = (
  owedTo: OwedTo,
): Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | PaymentBatches.PaymentBatches
    | Payables.Payables
    | AccountMappings.AccountMappings
    | JournalRecorder.JournalRecorder
  >
> =>
  Subscriber.make(
    NAME,
    [PaymentBatchEvent.Completed, PaymentBatchEvent.PaymentReturned],
    Effect.fnUntraced(function* (event) {
      const { companyId, paymentBatchId, on: date } = event.payload;
      const source = sourceOf(paymentBatchId);
      const recorder = yield* JournalRecorder.JournalRecorder;
      const post = Effect.gen(function* () {
        if (event.type === PaymentBatchEvent.PaymentReturned.type) {
          const key = keyOf(event.payload.paymentId);
          yield* recorder.retract({ key: `${key}/returned`, retracts: key, source, date });
          return;
        }
        const batch = yield* PaymentBatches.PaymentBatches.use(({ get }) => get(paymentBatchId));
        const { rules } = yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping);
        // One that came back since has what it cost still, and its own event takes it back.
        yield* Effect.forEach(
          batch.payments,
          Effect.fnUntraced(function* (payment) {
            const lines = yield* Effect.fromResult(
              JournalLines.make(yield* partsOf(owedTo, payment, batch), rules),
            );
            if (!Array.isReadonlyArrayNonEmpty(lines)) return;
            yield* recorder.record({
              key: keyOf(payment.id),
              source,
              date,
              description: `Payment batch ${batch.number}`,
              lines,
            });
          }),
          { concurrency: 1, discard: true },
        );
      });
      yield* Tenancy.withCompany(post, companyId);
    }, Auth.System.provide(NAME)),
  );

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on a payment that is still to be posted in it.
 */
export const poster: WaitingPostings.Poster = {
  name: NAME,
  events: [
    WaitingPostings.posted(PaymentBatchEvent.Completed, ({ payload }) => Option.some(payload.on)),
    WaitingPostings.posted(PaymentBatchEvent.PaymentReturned, ({ payload }) =>
      Option.some(payload.on),
    ),
  ],
};
