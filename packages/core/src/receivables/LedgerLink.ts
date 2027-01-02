/**
 * Customers' payments in the general ledger: a subscriber that records a
 * journal of each payment and refund, and of what the exchange rate did
 * between a document and what settled it, and takes them back.
 *
 * A payment's journal debits the bank, and credits what the customer owes; a
 * refund's is the other way round. The accounts are those that the company's
 * `AccountMappings` gives for these purposes:
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `invoicing.receivable` | what customers owe, as `invoicing/LedgerLink` posts it |
 * | `receivables.bank` | where the money is |
 * | `exchange.gain`, `exchange.loss` | exchange differences, as `ledger/ExchangeAccounts` says |
 *
 * Invoices and credit notes are posted by `invoicing/LedgerLink`. With both,
 * the receivable account comes to what the open receivables do, in the base
 * currency.
 *
 * See {@link postPayments} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as CalendarDate from "../CalendarDate.js";
import * as Invoice from "../invoicing/Invoice.js";
import * as InvoiceLedgerLink from "../invoicing/LedgerLink.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as ExchangeAccounts from "../ledger/ExchangeAccounts.js";
import * as JournalLines from "../ledger/JournalLines.js";
import * as JournalRecorder from "../ledger/JournalRecorder.js";
import * as WaitingPostings from "../ledger/WaitingPostings.js";
import * as Money from "../Money.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as Allocation from "./Allocation.js";
import * as AllocationEvent from "./AllocationEvent.js";
import * as CustomerPayment from "./CustomerPayment.js";
import * as CustomerPaymentEvent from "./CustomerPaymentEvent.js";
import type * as Receivable from "./Receivable.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "receivables";

/** What payments post to accounts for, beside `invoicing.receivable` and the exchange differences. */
export const purposes = {
  /** Where the money is. Its rules may depend on how it moved, the fact `paymentMethod`. */
  bank: AccountMapping.Purpose.make(`${MODULE}.bank`),
} as const;

/**
 * What payments need accounts for, for the host's `PostingNeeds.layer`,
 * beside invoicing's and `ExchangeAccounts.needs`.
 */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: MODULE, purpose: purposes.bank, kinds: ["asset", "liability"], isOptional: false },
];

/** The subscriber's name, and that of the system principal it posts as. */
export const NAME = "receivables.post-payments";

const events = [
  CustomerPaymentEvent.Recorded,
  CustomerPaymentEvent.Voided,
  AllocationEvent.Created,
  AllocationEvent.Undone,
] as const;

const negated = ({ amount, currency }: Money.Money) =>
  Money.make(BigDecimal.negate(amount), currency);

/** What a customer of a category owes is posted to the account that their invoices are. */
const receivableOf = (category: Option.Option<Receivable.Text>): AccountMapping.ResolveInput => ({
  purpose: InvoiceLedgerLink.purposes.receivable,
  facts: { documentType: Invoice.ENTITY, ...AccountMapping.factOf("partyCategory", category) },
});

/** Something that is posted: its journal's key, what it is of, and its parts, which add up to zero. */
interface Posting {
  readonly key: string;
  readonly source: { readonly entityKind: string; readonly entityId: string };
  readonly description: string;
  readonly parts: ReadonlyArray<JournalLines.Part>;
}

const ofPayment = ({
  customerPaymentId,
  kind,
  number,
  method,
  amount,
  base,
  rate,
  accountCategory,
}: CustomerPaymentEvent.Payload): Posting => {
  const signed = (each: Money.Money) => (kind === "payment" ? each : negated(each));
  const part = (
    use: AccountMapping.ResolveInput,
    sign: (each: Money.Money) => Money.Money,
  ): JournalLines.Part => ({
    ...use,
    amount: sign(signed(base)),
    ...(rate.from !== rate.to && { original: { amount: sign(signed(amount)), rate } }),
  });
  return {
    key: `receivables.customer-payment/${customerPaymentId}`,
    source: { entityKind: CustomerPayment.ENTITY, entityId: customerPaymentId },
    description: `${kind === "payment" ? "Payment" : "Refund"} ${number}`,
    parts: [
      part(
        {
          purpose: purposes.bank,
          facts: { paymentMethod: method, documentType: CustomerPayment.ENTITY },
        },
        (each) => each,
      ),
      part(receivableOf(Option.fromUndefinedOr(accountCategory)), negated),
    ],
  };
};

/**
 * What the receivable account has over what is open, once an allocation took
 * each side off at its own rate. Where the two are of different categories,
 * each side is taken off its own account.
 */
const ofAllocation = ({
  allocationId,
  base,
  creditBase,
  owedCategory,
  creditCategory,
}: AllocationEvent.Payload): Posting => {
  const owed = receivableOf(Option.fromUndefinedOr(owedCategory));
  const credit = receivableOf(Option.fromUndefinedOr(creditCategory));
  const gained = Money.make(BigDecimal.subtract(creditBase.amount, base.amount), base.currency);
  return {
    key: `receivables.allocation/${allocationId}`,
    source: { entityKind: Allocation.ENTITY, entityId: allocationId },
    description: owedCategory === creditCategory ? "Exchange difference" : "Allocation",
    parts: [
      ...(owedCategory === creditCategory
        ? [{ ...owed, amount: gained }]
        : [
            { ...credit, amount: creditBase },
            { ...owed, amount: negated(base) },
          ]),
      ExchangeAccounts.partOf(gained),
    ],
  };
};

const isPosted = ({ parts }: Posting) => Array.some(parts, ({ amount }) => !Money.isZero(amount));

const record = Effect.fnUntraced(function* (posting: Posting, date: CalendarDate.CalendarDate) {
  if (!isPosted(posting)) return;
  const { rules } = yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping);
  const { key, source, description, parts } = posting;
  const lines = yield* Effect.fromResult(JournalLines.make(parts, rules));
  yield* JournalRecorder.JournalRecorder.use((recorder) =>
    recorder.record({ key, source, date, description, lines }),
  );
});

const retract = Effect.fnUntraced(function* (posting: Posting, date: CalendarDate.CalendarDate) {
  if (!isPosted(posting)) return;
  const { key, source } = posting;
  yield* JournalRecorder.JournalRecorder.use((recorder) =>
    recorder.retract({ key: `${key}/void`, retracts: key, source, date }),
  );
});

/**
 * Records a journal of each payment and refund on its own day, and of the
 * exchange difference of each allocation that has one, and takes each back
 * on the day that it was voided or undone. An allocation between a credit and
 * something owed of different `accountCategory` moves the amount between
 * their accounts too.
 *
 * It posts as the system principal {@link NAME}, which the host's policies
 * let do `account-mapping:read` and `journal:record`. A purpose with no
 * account fails it (`ledger.account-mapping-missing`): map one, and have the
 * outbox deliver the event again.
 *
 * @example
 * ```ts
 * import * as Array from "effect/Array";
 * import * as Effect from "effect/Effect";
 * import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
 * import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([InvoiceLedgerLink.postInvoices, LedgerLink.postPayments]);
 *
 * // No period closes while one of their events waits.
 * export const waiting = WaitingPostings.layer([InvoiceLedgerLink.poster, LedgerLink.poster]);
 *
 * // `AccountMappings.readiness` says what has no account yet.
 * export const posting = PostingNeeds.layer(
 *   Array.flatten([InvoiceLedgerLink.needs, LedgerLink.needs, ExchangeAccounts.needs]),
 * );
 * ```
 */
export const postPayments: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<AccountMappings.AccountMappings | JournalRecorder.JournalRecorder>
> = Subscriber.make(NAME, events, (event) =>
  Match.value(event).pipe(
    Match.discriminatorsExhaustive("type")({
      [CustomerPaymentEvent.Recorded.type]: ({ payload }) =>
        record(ofPayment(payload), payload.date),
      [CustomerPaymentEvent.Voided.type]: ({ payload }) => retract(ofPayment(payload), payload.on),
      [AllocationEvent.Created.type]: ({ payload }) => record(ofAllocation(payload), payload.on),
      [AllocationEvent.Undone.type]: ({ payload }) => retract(ofAllocation(payload), payload.on),
    }),
    Tenancy.withCompany(event.payload.companyId),
    Auth.System.provide(NAME),
  ),
);

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on something that is still to be posted in it.
 */
export const poster: WaitingPostings.Poster = {
  name: NAME,
  events: [
    WaitingPostings.posted(CustomerPaymentEvent.Recorded, ({ payload }) =>
      Option.some(payload.date),
    ),
    WaitingPostings.posted(CustomerPaymentEvent.Voided, ({ payload }) => Option.some(payload.on)),
    WaitingPostings.posted(AllocationEvent.Created, ({ payload }) =>
      isPosted(ofAllocation(payload)) ? Option.some(payload.on) : Option.none(),
    ),
    WaitingPostings.posted(AllocationEvent.Undone, ({ payload }) =>
      isPosted(ofAllocation(payload)) ? Option.some(payload.on) : Option.none(),
    ),
  ],
};
