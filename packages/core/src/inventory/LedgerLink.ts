/**
 * Inventory in the general ledger: a subscriber that records a journal of
 * whatever changes what stock is worth, and a report that compares the two.
 *
 * There is one journal for each `inventory.valuation.posted`. It debits stock
 * with what it is worth more, and an expense with any variance, and credits
 * what the other side is of. The accounts are those that the company's
 * `AccountMappings` gives for these purposes:
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `inventory.stock` | what stock is worth |
 * | `inventory.goods-received` | what came from a supplier and is not billed yet, or went back |
 * | `inventory.cost-of-goods-sold` | what went to a customer, or came back, and what it turned out to cost |
 * | `inventory.adjustment` | what was found or lost |
 * | `inventory.scrap` | what was thrown away |
 * | `inventory.landed-cost` | what it cost to get goods here, until it is billed |
 * | `inventory.variance` | what was paid beside what the stock is worth |
 * | `inventory.revaluation` | what another method or standard cost changed |
 * | `inventory.work-in-progress` | what production took, and what it made |
 * | `inventory.transfer` | what was moved to or from another company |
 *
 * A host may let its companies have one journal a day instead, with
 * {@link postValuationsAsChosen} and {@link postDays}.
 *
 * See {@link postValuations} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Actor from "../Actor.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import * as Decimal from "../Decimal.js";
import type * as EntityRef from "../EntityRef.js";
import { dateAt, everyPage, todayAt, zoneOf } from "../internal/service.js";
import type * as Account from "../ledger/Account.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as Balances from "../ledger/Balances.js";
import type * as Journal from "../ledger/Journal.js";
import * as JournalRecorder from "../ledger/JournalRecorder.js";
import type * as WaitingPostings from "../ledger/WaitingPostings.js";
import * as Money from "../Money.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as DailyJournals from "./DailyJournals.js";
import * as Stock from "./Stock.js";
import * as StockMove from "./StockMove.js";
import * as StockRecord from "./StockRecord.js";
import * as ValuationEvent from "./ValuationEvent.js";
import * as Valuations from "./Valuations.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "inventory";

const purpose = (name: string) => AccountMapping.Purpose.make(`${MODULE}.${name}`);

/** What inventory posts to accounts for. */
export const purposes = {
  /** What stock is worth. Its rules may depend on nothing but the product's category. */
  stock: purpose("stock"),
  /** What came from a supplier and is not billed yet. */
  goodsReceived: purpose("goods-received"),
  /** What went to customers. */
  costOfGoodsSold: purpose("cost-of-goods-sold"),
  /** What was found or lost. */
  adjustment: purpose("adjustment"),
  /** What was thrown away. */
  scrap: purpose("scrap"),
  /** What it cost to get goods here, until it is billed. */
  landedCost: purpose("landed-cost"),
  /** What was paid beside what the stock is worth. */
  variance: purpose("variance"),
  /** What another method or standard cost changed. */
  revaluation: purpose("revaluation"),
  /** What production took, and what it made. */
  workInProgress: purpose("work-in-progress"),
  /** What was moved to or from another company. */
  transfer: purpose("transfer"),
} as const;

const need = (
  which: AccountMapping.Purpose,
  kinds: AccountMapping.Need["kinds"],
  isOptional = false,
): AccountMapping.Need => ({ module: MODULE, purpose: which, kinds, isOptional });

/** What inventory needs accounts for, for the host's `PostingNeeds.layer`. */
export const needs: ReadonlyArray<AccountMapping.Need> = [
  need(purposes.stock, ["asset"]),
  need(purposes.goodsReceived, ["liability", "asset"]),
  need(purposes.costOfGoodsSold, ["expense"]),
  need(purposes.adjustment, ["expense", "income"]),
  need(purposes.scrap, ["expense"]),
  need(purposes.landedCost, ["liability", "asset", "expense"]),
  need(purposes.variance, ["expense", "income"]),
  need(purposes.revaluation, ["expense", "income", "equity"]),
  need(purposes.workInProgress, ["asset", "expense"], true),
  need(purposes.transfer, ["asset", "liability"], true),
];

/** The subscriber's name, and that of the system principal it posts as. */
export const NAME = "inventory.post-valuations";

type Posted = Effect.Success<ReturnType<typeof ValuationEvent.Posted.decode>>;
type Entry = Posted["payload"]["entries"][number];

const isWith = (move: Option.Option<StockMove.StockMove>, outside: StockRecord.Outside) =>
  Option.exists(move, ({ from, to }) =>
    Array.some([from, to], (place) => !StockRecord.isLocation(place) && place.outside === outside),
  );

/** What the other side of a move is of. */
const purposeOfMove = (kind: StockMove.Kind, move: Option.Option<StockMove.StockMove>) =>
  Match.value(kind).pipe(
    Match.when("receipt", () => purposes.goodsReceived),
    Match.when("issue", () => purposes.costOfGoodsSold),
    Match.when("return", () =>
      isWith(move, "supplier") ? purposes.goodsReceived : purposes.costOfGoodsSold,
    ),
    Match.when("adjustment", () => purposes.adjustment),
    Match.when("scrap", () => purposes.scrap),
    Match.when("transfer", () => purposes.transfer),
    Match.whenOr("production-consume", "production-output", () => purposes.workInProgress),
    Match.exhaustive,
  );

/** What the other side of an entry is of. */
const counterpartOf = ({ kind, moveKind }: Entry, move: Option.Option<StockMove.StockMove>) =>
  Match.value(kind).pipe(
    Match.whenOr("in", "out", () =>
      Option.match(moveKind, {
        onNone: () => purposes.adjustment,
        onSome: (each) => purposeOfMove(each, move),
      }),
    ),
    // What had left at a guess cost something else.
    Match.when("true-up", () => purposes.costOfGoodsSold),
    Match.when("landed", () => purposes.landedCost),
    Match.when("revaluation", () => purposes.revaluation),
    Match.exhaustive,
  );

/** What an entry comes to, which adds up to zero. */
const partsOf = (
  entry: Entry,
  move: Option.Option<StockMove.StockMove>,
  { source }: Posted["payload"],
  currency: Money.Money["currency"],
): ReadonlyArray<DailyJournals.Part> => {
  const { total, variance } = entry;
  // Stock goes by its category alone, so that it leaves the account it came to.
  const category = Option.match(entry.accountCategory, {
    onNone: () => ({}),
    onSome: (productCategory) => ({ productCategory }),
  });
  const warehouse = Option.flatMap(move, ({ from, to }) =>
    Array.findFirst([from, to], StockRecord.isLocation),
  );
  const facts: AccountMapping.Facts = {
    ...category,
    ...(Option.isSome(warehouse) && { warehouse: warehouse.value.warehouseId }),
    ...(Option.isSome(source) && { documentType: source.value.kind }),
  };
  const parts = [
    { purpose: purposes.stock, facts: category, amount: total.amount },
    { purpose: purposes.variance, facts, amount: variance.amount },
    {
      purpose: counterpartOf(entry, move),
      facts,
      amount: BigDecimal.negate(BigDecimal.sum(total.amount, variance.amount)),
    },
  ];
  return Array.flatMap(parts, ({ amount, ...part }) =>
    BigDecimal.isZero(amount) ? [] : [{ ...part, amount: Money.make(amount, currency) }],
  );
};

type Sum = Pick<Journal.LineInput, "accountId" | "side" | "amount">;

/** Debits first, then by account. */
const bySide = O.combine(
  O.mapInput(O.flip(O.String), ({ side }: Sum) => side),
  O.mapInput(O.String, ({ accountId }: Sum) => accountId),
);

/** The lines of a journal: one for each side of an account. */
const linesOf = Effect.fnUntraced(function* (
  parts: ReadonlyArray<DailyJournals.Part>,
  rules: ReadonlyArray<AccountMapping.Rule>,
) {
  const sums = yield* Effect.forEach(
    parts,
    ({ amount, ...input }) =>
      Effect.map(Effect.fromResult(AccountMapping.resolve(rules, input)), ({ accountId }): Sum => ({
        accountId,
        side: BigDecimal.isNegative(amount.amount) ? "credit" : "debit",
        amount: Money.make(BigDecimal.abs(amount.amount), amount.currency),
      })),
    { concurrency: 1 },
  );

  return Array.match(sums, {
    onEmpty: () => [],
    onNonEmpty: (all) =>
      Array.map(
        Array.groupWith(
          Array.sort(all, bySide),
          (left, right) =>
            left.accountId === right.accountId &&
            left.side === right.side &&
            left.amount.currency === right.amount.currency,
        ),
        (same): Journal.LineInput => ({
          accountId: same[0].accountId,
          side: same[0].side,
          amount: Money.make(
            BigDecimal.sumAll(Array.map(same, ({ amount }) => amount.amount)),
            same[0].amount.currency,
          ),
        }),
      ),
  });
});

/** What a journal is for, by why stock changed: `"Stock: receipt, true-up"`. */
const descriptionOf = (entries: ReadonlyArray<Entry>) =>
  `Stock: ${Array.join(
    Array.dedupe(
      Array.map(entries, ({ kind, moveKind }) =>
        kind === "in" || kind === "out" ? Option.getOrElse(moveKind, () => kind) : kind,
      ),
    ),
    ", ",
  )}`;

const sourceRef = ({ kind, id }: StockRecord.Source): EntityRef.EntityRef => ({
  entityKind: kind,
  entityId: id,
});

/** What a posting comes to, and the day it was posted where the company is. */
const readPosted = Effect.fnUntraced(function* ({ aggregate, occurredAt, payload }: Posted) {
  const company = yield* Company.get(payload.companyId);
  const stock = yield* Stock.Stock;
  const moves = HashMap.fromIterable(
    Array.map(
      yield* everyPage((page) =>
        stock.moves(
          {
            eq: {
              companyId: payload.companyId,
              postingId: StockMove.PostingId.make(aggregate.id),
            },
          },
          page,
        ),
      ),
      (move) => [move.id, move] as const,
    ),
  );
  const date = yield* dateAt(company, occurredAt);

  return {
    date,
    parts: Array.flatMap(payload.entries, (entry) =>
      partsOf(
        entry,
        Option.flatMap(entry.moveId, (id) => HashMap.get(moves, id)),
        payload,
        company.baseCurrency,
      ),
    ),
  };
});

/** Records a journal of some parts in the current company's ledger, by its mapping as it is now. */
const recordParts = Effect.fnUntraced(function* (
  parts: ReadonlyArray<DailyJournals.Part>,
  input: Omit<Journal.RecordInput, "lines">,
) {
  const { rules } = yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping);
  const lines = yield* linesOf(parts, rules);
  return yield* JournalRecorder.JournalRecorder.use((recorder) =>
    recorder.record({ ...input, lines }),
  );
});

/** Records the journal of one posting. */
const recordPosting = (
  { aggregate, payload: { entries, source } }: Posted,
  { date, parts }: Effect.Success<ReturnType<typeof readPosted>>,
) =>
  recordParts(parts, {
    key: `inventory.valuation/${aggregate.id}`,
    ...(Option.isSome(source) && { source: sourceRef(source.value) }),
    date,
    description: descriptionOf(entries),
  });

/** What the subscribers need. */
type Needed =
  | Company.CompanyRepository
  | Stock.Stock
  | AccountMappings.AccountMappings
  | JournalRecorder.JournalRecorder;

/**
 * Records a journal of each posting that changed what stock is worth, on the
 * day it was posted where the company is, for the document it was for.
 *
 * It posts as the system principal {@link NAME}, which the host's policies
 * let do `stock:read`, `account-mapping:read` and `journal:record`. A purpose
 * with no account fails it (`ledger.account-mapping-missing`): map one, and
 * have the outbox deliver the event again.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([LedgerLink.postValuations]);
 *
 * // No period closes while one of its events waits.
 * export const waiting = Layer.unwrap(
 *   Effect.map(LedgerLink.poster, (poster) => WaitingPostings.layer([poster])),
 * );
 *
 * // `AccountMappings.readiness` says what has no account yet.
 * export const posting = PostingNeeds.layer(LedgerLink.needs);
 * ```
 */
export const postValuations: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Needed>
> = Subscriber.make(
  NAME,
  [ValuationEvent.Posted],
  Effect.fnUntraced(function* (event) {
    const posting = yield* readPosted(event);
    if (!Array.isReadonlyArrayNonEmpty(posting.parts)) return;
    yield* recordPosting(event, posting).pipe(Tenancy.withCompany(event.payload.companyId));
  }, Auth.System.provide(NAME)),
);

/**
 * {@link postValuations} for a host that lets each company choose, with
 * `DailyJournals`, to have one journal a day. Give the dispatcher this one in
 * its place: it has the same name, so nothing is posted again.
 *
 * What a company that chose so posts is collected, and {@link postDays}
 * records it once the day is over.
 */
export const postValuationsAsChosen: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Needed | DailyJournals.CollectedPostings>
> = Subscriber.make(
  NAME,
  [ValuationEvent.Posted],
  Effect.fnUntraced(function* (event) {
    const posting = yield* readPosted(event);
    if (!Array.isReadonlyArrayNonEmpty(posting.parts)) return;
    const collected = yield* DailyJournals.CollectedPostings;
    yield* Effect.flatMap(collected.eachOn(posting.date), (each) =>
      each === "day"
        ? collected.collect(posting.date, posting.parts)
        : Effect.asVoid(recordPosting(event, posting)),
    ).pipe(Tenancy.withCompany(event.payload.companyId));
  }, Auth.System.provide(NAME)),
);

type PostingError =
  | Effect.Error<ReturnType<typeof recordParts>>
  | Effect.Error<ReturnType<DailyJournals.Collection["take"]>>;

type PostingContext =
  | DailyJournals.CollectedPostings
  | Effect.Services<ReturnType<typeof recordParts>>
  | Effect.Services<ReturnType<DailyJournals.Collection["take"]>>;

/** Records what waits of a day, and then what arrived while it did. */
const postDay = (
  date: CalendarDate.CalendarDate,
): Effect.Effect<ReadonlyArray<Journal.Journal>, PostingError, PostingContext> =>
  Effect.gen(function* () {
    const collected = yield* DailyJournals.CollectedPostings;
    const batch = yield* collected.take(date);
    if (Option.isNone(batch)) return [];
    const { number, parts } = batch.value;
    const journal = yield* recordParts(parts, {
      // The batch is fixed, so a journal that was recorded and not settled is the same one.
      key: `inventory.valuation-day/${date}/${number}`,
      source: { entityKind: DailyJournals.DAY, entityId: date },
      date,
      description: number === 1 ? `Stock on ${date}` : `Stock on ${date}, posted late`,
    });
    yield* collected.settle({ date, number });
    const later = yield* postDay(date);

    return Array.prepend(later, journal);
  });

/**
 * Records the journals of the current company's days that are over, for one
 * that has chosen to have one a day, and gives them. What arrived after its
 * day was posted has another journal of the same day.
 *
 * Run it as a job after midnight where the company is, or more often: a day
 * is posted once, however often this runs or wherever it was interrupted. It
 * posts as {@link NAME}. A purpose with no account fails it
 * (`ledger.account-mapping-missing`), and that day and those after it wait
 * until it has one.
 */
export const postDays = Effect.fn("LedgerLink.postDays")(
  function* () {
    const collected = yield* DailyJournals.CollectedPostings;
    const today = yield* Effect.flatMap(
      Effect.flatMap(Tenancy.currentCompany, Company.get),
      todayAt,
    );
    const days = yield* collected.waiting(CalendarDate.addDays(today, -1));
    const journals = yield* Effect.forEach(days, postDay, { concurrency: 1 });

    return Array.flatten(journals);
  },
  Auth.System.provide(NAME),
  Actor.withActor(Actor.system(NAME)),
);

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on what stock is still to post in it.
 */
export const poster: Effect.Effect<WaitingPostings.Poster, never, Company.CompanyRepository> =
  Effect.map(Effect.service(Company.CompanyRepository), (companies) => ({
    name: NAME,
    events: [
      {
        type: ValuationEvent.Posted.type,
        // What cannot be told keeps every period from closing.
        dateOf: (envelope) =>
          ValuationEvent.Posted.decode(envelope).pipe(
            Effect.flatMap(({ payload }) => companies.get(payload.companyId)),
            Effect.flatMap((company) => dateAt(company, envelope.occurredAt)),
            Tenancy.withTenant(envelope.tenantId),
            Effect.option,
          ),
      },
    ],
  }));

/**
 * {@link poster} for {@link postValuationsAsChosen}: no period closes on a
 * day that is collected and not posted either.
 */
export const posterAsChosen: Effect.Effect<
  WaitingPostings.Poster,
  never,
  Company.CompanyRepository | DailyJournals.CollectedPostings
> = Effect.zipWith(
  poster,
  Effect.service(DailyJournals.CollectedPostings),
  (each, collected): WaitingPostings.Poster => ({
    ...each,
    collected: (to) =>
      Effect.map(
        collected.waiting(to),
        Array.map((date) => ({
          event: ValuationEvent.Posted.type,
          source: { entityKind: DailyJournals.DAY, entityId: date },
          date: Option.some(date),
        })),
      ),
  }),
);

/** What to compare. */
export interface ReconcileInput {
  /** The last day that counts: today, where the company is, unless given. */
  readonly asAt?: CalendarDate.CalendarDate;
  /**
   * The accounts that stock is in: those mapped for `inventory.stock` unless
   * given. Name the ones it was in before, when the mapping has changed.
   */
  readonly accountIds?: ReadonlyArray<Account.AccountId>;
}

/** What inventory and the ledger say of one document, of a day, or of all that names neither. */
export interface Difference {
  /** The document, or the day (`DailyJournals.DAY`) where one journal is of all of it. */
  readonly source: Option.Option<EntityRef.EntityRef>;
  /** What it changed what stock is worth by. */
  readonly valuation: Money.Money;
  /** What was posted to the stock accounts for it. */
  readonly ledger: Money.Money;
}

/** What stock is worth beside what the ledger says. */
export interface Reconciliation {
  /** The last day that counts. */
  readonly asAt: CalendarDate.CalendarDate;
  /** What stock is worth. */
  readonly valuation: Money.Money;
  /** What the stock accounts come to. */
  readonly ledger: Money.Money;
  /** What the ledger has beyond what stock is worth: zero when they agree. */
  readonly difference: Money.Money;
  /** The documents and days that the two do not agree on, which may cancel out. */
  readonly differences: ReadonlyArray<Difference>;
}

type Amounts = Pick<Difference, "source"> & {
  readonly valuation: BigDecimal.BigDecimal;
  readonly ledger: BigDecimal.BigDecimal;
};

/** What is posted to an account up to a day. */
const activityOf = (
  accountId: Account.AccountId,
  to: CalendarDate.CalendarDate,
): Effect.Effect<
  ReadonlyArray<Amounts>,
  Balances.ReadError,
  Balances.Balances | Effect.Services<ReturnType<Balances.Service["activity"]>>
> =>
  Balances.Balances.use(({ activity }) =>
    everyPage((page) =>
      Effect.map(activity(accountId, { ...page, to }), ({ entries, nextCursor }) => ({
        items: Array.map(entries, ({ source, debit, credit }) => ({
          source,
          valuation: Decimal.zero,
          ledger: BigDecimal.subtract(debit.amount, credit.amount),
        })),
        nextCursor,
      })),
    ),
  );

/** The last moment of a day where a company is. */
const endOf = (company: Company.Company, day: CalendarDate.CalendarDate) =>
  Effect.map(zoneOf(company), (timeZone) =>
    DateTime.toUtc(
      DateTime.subtract(
        DateTime.makeZonedUnsafe(`${CalendarDate.addDays(day, 1)}T00:00:00`, {
          timeZone,
          adjustForTimeZone: true,
        }),
        { milliseconds: 1 },
      ),
    ),
  );

/**
 * Compares what the current company's stock is worth at the end of a day with
 * what the ledger's stock accounts come to, by document. A day that has one
 * journal is compared as a whole.
 *
 * They differ while events wait to be posted, when a journal was moved to a
 * later period, and when somebody else posted to a stock account. It reads
 * everything up to the day, as the caller, who may read the valuation, the
 * account mapping and the ledger.
 */
export const reconcile = Effect.fn("LedgerLink.reconcile")(function* (input: ReconcileInput = {}) {
  const companyId = yield* Tenancy.currentCompany;
  const company = yield* Company.get(companyId);
  const asAt = input.asAt ?? (yield* todayAt(company));
  const at = yield* endOf(company, asAt);
  const accountIds =
    input.accountIds ??
    Array.flatMap(
      (yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping)).rules,
      (rule) => (rule.purpose === purposes.stock ? [rule.accountId] : []),
    );
  const valuations = yield* Valuations.Valuations;
  const entries = yield* everyPage((page) =>
    valuations.entries({ eq: { companyId }, range: { postedAt: { lte: at } } }, page),
  );
  const posted = yield* Effect.forEach(
    Array.dedupe(accountIds),
    (accountId) => activityOf(accountId, asAt),
    { concurrency: 1 },
  );

  // A day's journal names no document, so what was posted that day is compared with it together.
  const days = HashSet.fromIterable(
    Array.flatMap(Array.flatten(posted), ({ source }) =>
      Option.match(source, {
        onNone: () => [],
        onSome: ({ entityKind, entityId }) => (entityKind === DailyJournals.DAY ? [entityId] : []),
      }),
    ),
  );
  const zone = yield* zoneOf(company);
  const sourceOf = ({ source, postedAt }: (typeof entries)[number]) => {
    const day = CalendarDate.fromDateTime(DateTime.setZone(postedAt, zone));
    return HashSet.has(days, day)
      ? Option.some({ entityKind: DailyJournals.DAY, entityId: day })
      : Option.map(source, sourceRef);
  };

  const bySource = Array.reduce(
    [
      ...Array.map(entries, (entry) => ({
        source: sourceOf(entry),
        valuation: entry.total.amount,
        ledger: Decimal.zero,
      })),
      ...Array.flatten(posted),
    ],
    HashMap.empty<string, Amounts>(),
    (all, each) =>
      HashMap.modifyAt(
        all,
        Option.match(each.source, {
          onNone: () => "",
          onSome: ({ entityKind, entityId }) => `${entityKind}/${entityId}`,
        }),
        (before) =>
          Option.some(
            Option.match(before, {
              onNone: () => each,
              onSome: ({ source, valuation, ledger }) => ({
                source,
                valuation: BigDecimal.sum(valuation, each.valuation),
                ledger: BigDecimal.sum(ledger, each.ledger),
              }),
            }),
          ),
      ),
  );
  const sums = Array.map(
    Array.sortWith(HashMap.entries(bySource), ([key]) => key, O.String),
    ([, each]) => each,
  );
  const inBase = (amount: BigDecimal.BigDecimal) => Money.make(amount, company.baseCurrency);
  const valuation = BigDecimal.sumAll(Array.map(sums, (each) => each.valuation));
  const ledger = BigDecimal.sumAll(Array.map(sums, (each) => each.ledger));
  return {
    asAt,
    valuation: inBase(valuation),
    ledger: inBase(ledger),
    difference: inBase(BigDecimal.subtract(ledger, valuation)),
    differences: Array.flatMap(sums, (each) =>
      BigDecimal.equals(each.valuation, each.ledger)
        ? []
        : [
            {
              source: each.source,
              valuation: inBase(each.valuation),
              ledger: inBase(each.ledger),
            },
          ],
    ),
  } satisfies Reconciliation;
});
