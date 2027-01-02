/**
 * Invoices and credit notes in the general ledger: a subscriber that records a
 * journal of each that is issued, and takes it back when it is voided.
 *
 * An invoice's journal debits what the customer owes, and credits what was
 * sold and the tax on it. A credit note's is the other way round. The accounts are those that the company's `AccountMappings`
 * gives for these purposes:
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `invoicing.receivable` | what customers owe |
 * | `invoicing.revenue` | what was sold, before tax |
 * | `tax.collected` | the tax of each code, as `tax/TaxAccounts` says |
 *
 * See {@link postInvoices} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as DimensionSet from "../DimensionSet.js";
import type * as EntityRef from "../EntityRef.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as Accounts from "../ledger/Accounts.js";
import type * as Journal from "../ledger/Journal.js";
import * as JournalLines from "../ledger/JournalLines.js";
import * as JournalRecorder from "../ledger/JournalRecorder.js";
import * as Journals from "../ledger/Journals.js";
import * as LedgerRules from "../ledger/Rules.js";
import * as WaitingPostings from "../ledger/WaitingPostings.js";
import * as Money from "../Money.js";
import * as Outbox from "../Outbox.js";
import * as Subscriber from "../Subscriber.js";
import * as TaxAccounts from "../tax/TaxAccounts.js";
import * as Tenancy from "../Tenancy.js";
import * as CreditNote from "./CreditNote.js";
import * as CreditNoteEvent from "./CreditNoteEvent.js";
import * as CreditNotes from "./CreditNotes.js";
import * as InvoiceEvent from "./InvoiceEvent.js";
import * as InvoicePostings from "./InvoicePostings.js";
import * as Invoices from "./Invoices.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "invoicing";

/** What invoicing posts to accounts for. */
export const purposes = {
  /** What customers owe. Its rules may depend on the customer's category. */
  receivable: AccountMapping.Purpose.make(`${MODULE}.receivable`),
  /** What was sold, before tax. Its rules may depend on the product's category and the customer's. */
  revenue: AccountMapping.Purpose.make(`${MODULE}.revenue`),
} as const;

/** What invoicing needs accounts for, for the host's `PostingNeeds.layer`, beside `TaxAccounts.needs`. */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: MODULE, purpose: purposes.receivable, kinds: ["asset"], isOptional: false },
  { module: MODULE, purpose: purposes.revenue, kinds: ["income"], isOptional: false },
];

/** The subscriber's name, and that of the system principal it posts as. */
export const NAME = "invoicing.post-invoices";

const events = [
  InvoiceEvent.Issued,
  InvoiceEvent.Voided,
  CreditNoteEvent.Issued,
  CreditNoteEvent.Voided,
] as const;

const negated = ({ amount, currency }: Money.Money) =>
  Money.make(BigDecimal.negate(amount), currency);

/** What a document comes to for each purpose, which adds up to zero. */
const partsOf = ({
  documentType,
  accountCategory: partyCategory,
  lines,
  tax,
  base,
}: InvoicePostings.Billed): ReadonlyArray<JournalLines.Part> => {
  const { rate } = base;
  const customer = AccountMapping.factOf("partyCategory", partyCategory);
  /** An amount as an invoice has it, which a credit note takes off again. */
  const signed = (amount: Money.Money) =>
    documentType === CreditNote.ENTITY ? negated(amount) : amount;
  const part = (
    { purpose, facts }: AccountMapping.ResolveInput,
    amount: Money.Money,
    original: Money.Money,
    dimensions = DimensionSet.empty,
  ): JournalLines.Part => ({
    purpose,
    facts: { ...facts, documentType },
    amount: signed(amount),
    dimensions,
    ...(rate.from !== rate.to && { original: { amount: signed(original), rate } }),
  });
  return [
    part({ purpose: purposes.receivable, facts: customer }, base.gross, tax.gross),
    ...Array.map(
      Array.zip(Array.zip(lines, tax.lines), base.lines),
      ([[{ accountCategory, dimensions }, original], { net }]) =>
        part(
          {
            purpose: purposes.revenue,
            facts: {
              ...customer,
              ...AccountMapping.factOf("productCategory", accountCategory),
            },
          },
          negated(net),
          negated(original.net),
          dimensions,
        ),
    ),
    ...Array.zipWith(tax.codes, base.codes, (original, { tax: amount }) =>
      part(
        TaxAccounts.accountOf({ code: original.code, use: "sales" }),
        negated(amount),
        negated(original.tax),
      ),
    ),
  ];
};

const isPosted = (parts: ReadonlyArray<JournalLines.Part>) =>
  Array.some(parts, ({ amount: { amount } }) => !BigDecimal.isZero(amount));

type Kept = Pick<InvoicePostings.Billed, "documentType" | "id">;

/** The key of a document's journal, and that of the one that takes it back. */
const keysOf = ({ documentType, id }: Kept) => {
  const key: Journal.Key =
    documentType === CreditNote.ENTITY ? `invoicing.credit-note/${id}` : `invoicing.invoice/${id}`;
  return { issued: key, voided: `${key}/void` };
};

const sourceOf = ({ documentType, id }: Kept): EntityRef.EntityRef => ({
  entityKind: documentType,
  entityId: id,
});

const linesFor = (parts: ReadonlyArray<JournalLines.Part>) =>
  Effect.flatMap(
    AccountMappings.AccountMappings.use(({ mapping }) => mapping),
    ({ rules }) => Effect.fromResult(JournalLines.make(parts, rules)),
  );

/**
 * Records a journal of each invoice and credit note on its own day, and takes
 * it back on the day it is voided. One that comes to nothing has none.
 *
 * It posts as the system principal {@link NAME}, which the host's policies
 * let do `invoice:read`, `credit-note:read`, `account-mapping:read` and `journal:record`. A
 * purpose with no account fails it (`ledger.account-mapping-missing`): map
 * one, and have the outbox deliver the event again.
 *
 * @example
 * ```ts
 * import * as Array from "effect/Array";
 * import * as Effect from "effect/Effect";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 * import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([LedgerLink.postInvoices]);
 *
 * // No period closes while one of its events waits.
 * export const waiting = WaitingPostings.layer([LedgerLink.poster]);
 *
 * // `AccountMappings.readiness` says what has no account yet.
 * export const posting = PostingNeeds.layer(
 *   Array.appendAll(LedgerLink.needs, TaxAccounts.needs),
 * );
 * ```
 */
export const postInvoices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | Invoices.Invoices
    | CreditNotes.CreditNotes
    | AccountMappings.AccountMappings
    | JournalRecorder.JournalRecorder
  >
> = Subscriber.make(
  NAME,
  events,
  Effect.fnUntraced(function* (event) {
    const document: InvoicePostings.Posted =
      event.type === CreditNoteEvent.Issued.type || event.type === CreditNoteEvent.Voided.type
        ? yield* CreditNotes.CreditNotes.use(({ get }) => get(event.payload.creditNoteId))
        : yield* Invoices.Invoices.use(({ get }) => get(event.payload.invoiceId));
    const billed = Option.filter(InvoicePostings.billedOf(document), (each) =>
      isPosted(partsOf(each)),
    );
    if (Option.isNone(billed)) return;
    const recorder = yield* JournalRecorder.JournalRecorder;
    const source = sourceOf(billed.value);
    const keys = keysOf(billed.value);
    const record = (date: Journal.Journal["date"], description: string) =>
      Effect.flatMap(linesFor(partsOf(billed.value)), (lines) =>
        recorder.record({ key: keys.issued, source, date, description, lines }),
      );
    const retract = (date: Journal.Journal["date"]) =>
      recorder.retract({ key: keys.voided, retracts: keys.issued, source, date });
    yield* Match.value(event).pipe(
      Match.discriminatorsExhaustive("type")({
        [InvoiceEvent.Issued.type]: ({ payload: { number, date } }) =>
          record(date, `Invoice ${number}`),
        [CreditNoteEvent.Issued.type]: ({ payload: { number, date } }) =>
          record(date, `Credit note ${number}`),
        [InvoiceEvent.Voided.type]: ({ payload: { on } }) => retract(on),
        [CreditNoteEvent.Voided.type]: ({ payload: { on } }) => retract(on),
      }),
      Tenancy.withCompany(document.companyId),
    );
  }, Auth.System.provide(NAME)),
);

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on a document that is still to be posted in it.
 */
export const poster: WaitingPostings.Poster = {
  name: NAME,
  events: [
    WaitingPostings.posted(InvoiceEvent.Issued, ({ payload }) => Option.some(payload.date)),
    WaitingPostings.posted(InvoiceEvent.Voided, ({ payload }) => Option.some(payload.on)),
    WaitingPostings.posted(CreditNoteEvent.Issued, ({ payload }) => Option.some(payload.date)),
    WaitingPostings.posted(CreditNoteEvent.Voided, ({ payload }) => Option.some(payload.on)),
  ],
};

/**
 * Asks the ledger in the company's own name, as the system principal. What
 * the host's policies do not let it do is `Unavailable`.
 */
const asSystem =
  (companyId: Tenancy.CompanyId) =>
  <A, E extends BizError.BizError, R>(self: Effect.Effect<A, E | BizError.Forbidden, R>) =>
    self.pipe(
      Effect.catchTag("Forbidden", () =>
        Effect.fail(new BizError.Unavailable({ service: "InvoicePostings" })),
      ),
      Tenancy.withCompany(companyId),
      Authorization.withActor(),
      Auth.System.provide(NAME),
    );

/** What a document that nobody is still to post is, by how many of its journals there are. */
const settledAs = (
  { length }: ReadonlyArray<Journal.JournalId>,
  wanted: ReadonlyArray<Journal.Key>,
): InvoicePostings.PostingStatus => {
  if (length === wanted.length) return "posted";
  return length === 0 ? "none" : "refused";
};

const dependencies = Effect.all(
  {
    mappings: Effect.service(AccountMappings.AccountMappings),
    accounts: Effect.service(Accounts.Accounts),
    journals: Effect.service(Journals.Journals),
    outbox: Effect.service(Outbox.Outbox),
  },
  { concurrency: 1 },
);

/**
 * `InvoicePostings` over effect-biz's ledger: nothing is issued that has no
 * account to go to, and everything says whether it is posted.
 *
 * It asks as the system principal {@link NAME}, which the host's policies also
 * let do `ledger-account:read` and `journal:list`.
 *
 * @example
 * ```ts
 * import * as Layer from "effect/Layer";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
 *
 * // Provide it to the invoicing provider, over the ledger and the outbox.
 * console.log(Layer.isLayer(LedgerLink.layerPostings)); // true
 * ```
 */
export const layerPostings: Layer.Layer<
  InvoicePostings.InvoicePostings,
  never,
  AccountMappings.AccountMappings | Accounts.Accounts | Journals.Journals | Outbox.Outbox
> = Layer.effect(
  InvoicePostings.InvoicePostings,
  Effect.map(dependencies, ({ mappings, accounts, journals, outbox }) => {
    /** What is still to be done of a document, and was refused. */
    const undelivered = (id: InvoicePostings.Billed["id"]) =>
      Effect.map(
        outbox.undelivered([{ name: NAME, types: Array.map(events, ({ type }) => type) }]),
        Array.filter(({ envelope }) => envelope.aggregate.id === id),
      );
    return {
      check: Effect.fnUntraced(
        function* (billed) {
          const { rules } = yield* mappings.mapping.pipe(
            // Only a change may be refused for these.
            Effect.catchTags({
              ConcurrencyConflict: Effect.die,
              InvalidTransition: Effect.die,
              NotFound: Effect.die,
              Unsupported: Effect.die,
              ValidationError: Effect.die,
            }),
          );
          const lines = yield* Effect.fromResult(JournalLines.make(partsOf(billed), rules));
          const known = yield* Effect.forEach(
            Array.dedupe(Array.map(lines, ({ accountId }) => accountId)),
            (id) =>
              accounts.get(id).pipe(
                Effect.asSome,
                Effect.catchTag("NotFound", () => Effect.succeedNone),
              ),
            { concurrency: 1 },
          );
          yield* Effect.fromResult(
            LedgerRules.checkAccounts(lines, Array.getSomes(known), "module"),
          );
        },
        (self, { companyId }) => self.pipe(asSystem(companyId)),
      ),
      postingOf: Effect.fnUntraced(function* (document) {
        const billed = Option.filter(InvoicePostings.billedOf(document), (each) =>
          isPosted(partsOf(each)),
        );
        if (Option.isNone(billed)) return InvoicePostings.none;
        const keys = keysOf(billed.value);
        const wanted = document.status === "voided" ? [keys.issued, keys.voided] : [keys.issued];
        // The outbox first: what is posted in between is then found in the ledger.
        const left = yield* undelivered(document.id);
        const found = yield* journals.find({ keys: wanted }).pipe(
          Effect.map(({ items }) => Option.some(items)),
          Effect.catchTags({
            // A ledger that cannot be asked by key has whatever nobody is still to post.
            Unsupported: () => Effect.succeedNone,
            ValidationError: Effect.die,
          }),
          asSystem(document.companyId),
        );
        const journalIds = Array.flatMap(wanted, (key) =>
          Array.flatMap(
            Option.getOrElse(found, () => []),
            (journal) => (Option.contains(journal.key, key) ? [journal.id] : []),
          ),
        );
        const refused = Array.findFirst(left, ({ status }) => status === "dead");
        const waiting = Option.orElse(refused, () => Array.head(left));

        return {
          status: Option.match(waiting, {
            onSome: () => (Option.isSome(refused) ? "refused" : "waiting"),
            onNone: () => (Option.isNone(found) ? "posted" : settledAs(journalIds, wanted)),
          }),
          journalIds,
          error: Option.flatMap(waiting, ({ error }) => error),
        };
      }),
    };
  }),
);
