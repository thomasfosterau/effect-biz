/**
 * A ledger in memory, written on nothing but what the module offers a provider.
 * It does what the contract asks for and no more: no other currencies, no
 * events, and no transactions.
 */

import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Query from "@thomasfosterau/effect-biz/Query";
import * as Revision from "@thomasfosterau/effect-biz/Revision";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import type * as Result from "effect/Result";
import * as Account from "../../src/ledger/Account.ts";
import * as AccountMapping from "../../src/ledger/AccountMapping.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as Closing from "../../src/ledger/Closing.ts";
import * as FinancialStatements from "../../src/ledger/FinancialStatements.ts";
import * as Journal from "../../src/ledger/Journal.ts";
import * as JournalRecorder from "../../src/ledger/JournalRecorder.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import * as Period from "../../src/ledger/Period.ts";
import * as Periods from "../../src/ledger/Periods.ts";
import * as Rules from "../../src/ledger/Rules.ts";
import { expecting, fieldsOf, patched, refuseIf } from "../../src/ProviderInternal.ts";
import { AUD } from "../catalogue/fixtures.ts";

type Kept = Account.Account | Journal.Journal;

/** What a provider may leave out. */
interface Options {
  /** It has no groups, keeps nothing of cash flow, does not compare revisions, and closes nothing. */
  readonly isLesser: boolean;
}

const today = CalendarDate.CalendarDate.make("2026-01-31");
const july = new Company.FiscalYearStart({ month: 7, day: 1 });
const latest = O.max<CalendarDate.CalendarDate>(O.String);
const firstRevision = Option.some(Revision.Revision.make("1"));

/** The revision after one: they count up. */
const after = ({ revision }: Pick<Kept, "revision">) =>
  Option.map(revision, (each) => Revision.Revision.make(`${Number(each) + 1}`));

/** What `Query.run` needs, beside the fields it asks about. */
const auditOf = (isArchived: boolean) =>
  new Audit.AuditFields({
    createdAt: DateTime.makeUnsafe(0),
    createdBy: "test",
    updatedAt: DateTime.makeUnsafe(0),
    updatedBy: "test",
    version: 1,
    archivedAt: isArchived ? Option.some(DateTime.makeUnsafe(0)) : Option.none(),
  });

/** What a query looks at of an account, and the account itself. */
type AccountRow = Account.Account & Audit.Audited & { readonly account: Account.Account };

/** What a query looks at of a journal, and the journal itself. */
type JournalRow = Journal.Journal & Audit.Audited & { readonly journal: Journal.Journal };

/** The order that a query asks for, as one of its rows. */
const sortOf = <A>(sort: ReadonlyArray<Query.Sort<A>> = []) =>
  Array.map(sort, ({ field, direction = "asc" }) => ({ field, direction }));

/** The things of one kind that a ledger keeps. */
const shelf = Effect.fnUntraced(function* <A extends Kept>(entity: string) {
  const all = yield* Ref.make<ReadonlyArray<A>>([]);

  /** The company's. */
  const list = Effect.flatMap(Tenancy.currentCompany, (companyId) =>
    Effect.map(
      Ref.get(all),
      Array.filter((each) => each.companyId === companyId),
    ),
  );
  return {
    list,
    load: (id: A["id"], revision?: Revision.Revision) =>
      Effect.flatMap(list, (each) =>
        Effect.fromOption(
          Array.findFirst(each, (one) => one.id === id),
          () => new BizError.NotFound({ entity, id }),
        ),
      ).pipe(
        Effect.tap((found) =>
          refuseIf(
            revision !== undefined && !Option.contains(found.revision, revision),
            () =>
              new BizError.ConcurrencyConflict({
                entity,
                id,
                expected: `${revision}`,
                actual: Option.getOrElse(found.revision, () => "none"),
              }),
          ),
        ),
      ),
    nextId: Effect.map(Ref.get(all), ({ length }) => `${entity}-${length + 1}`),
    add: (next: A) => Effect.as(Ref.update(all, Array.append(next)), next),
    save: (next: A) =>
      Effect.as(
        Ref.update(
          all,
          Array.map((each) => (each.id === next.id ? next : each)),
        ),
        next,
      ),
  };
});

const priced = ({
  accountId,
  side,
  amount,
  base,
  dimensions = DimensionSet.empty,
  memo,
}: Journal.LineInput): Journal.Line => ({
  accountId,
  side,
  // It has no rates of its own: another currency comes with what it is in this one.
  amount: base ?? amount,
  original: Option.none(),
  dimensions,
  memo: Option.fromUndefinedOr(memo),
});

const make = Effect.fnUntraced(function* ({ isLesser }: Options) {
  const accounts = yield* shelf<Account.Account>(Account.ENTITY);
  const journals = yield* shelf<Journal.Journal>(Journal.ENTITY);
  const allBooks = yield* Ref.make(HashMap.empty<Tenancy.CompanyId, Period.Books>());
  const comparesRevisions = !isLesser;

  /** What the company has closed, at the revision given, if any. */
  const loadBooks = Effect.fnUntraced(function* (revision?: Revision.Revision) {
    const companyId = yield* Tenancy.currentCompany;
    const books = Option.getOrElse(
      HashMap.get(yield* Ref.get(allBooks), companyId),
      () => new Period.Books({ ...Closing.untouched, companyId, revision: firstRevision }),
    );
    yield* refuseIf(
      revision !== undefined && !Option.contains(books.revision, revision),
      () =>
        new BizError.ConcurrencyConflict({
          entity: Period.ENTITY,
          id: companyId,
          expected: `${revision}`,
          actual: Option.getOrElse(books.revision, () => "none"),
        }),
    );

    return books;
  });
  const saveBooks = (from: Period.Books, change: Partial<Period.Books>) => {
    const next = new Period.Books({ ...fieldsOf(from), ...change, revision: after(from) });
    return Effect.as(Ref.update(allBooks, HashMap.set(from.companyId, next)), next);
  };
  const open = Effect.fnUntraced(function* (
    date: CalendarDate.CalendarDate,
    caller: Journals.Caller,
  ) {
    const books = yield* Effect.orDie(loadBooks());
    yield* Effect.fromResult(Closing.checkOpen(books, date, caller));
  });
  const openDay = Effect.fnUntraced(function* (date: CalendarDate.CalendarDate) {
    const books = yield* Effect.orDie(loadBooks());
    return yield* Effect.fromResult(Closing.openDay(books, date));
  });

  const accountOf = (each: Account.Account) =>
    isLesser ? new Account.Account({ ...fieldsOf(each), revision: Option.none() }) : each;
  const journalOf = (each: Journal.Journal) =>
    isLesser ? new Journal.Journal({ ...fieldsOf(each), revision: Option.none() }) : each;

  const saveAccount = (from: Account.Account, change: Partial<Account.Account>) =>
    Effect.map(
      accounts.save(new Account.Account({ ...fieldsOf(from), ...change, revision: after(from) })),
      accountOf,
    );
  const saveJournal = (from: Journal.Journal, change: Partial<Journal.Journal>) =>
    Effect.map(
      journals.save(new Journal.Journal({ ...fieldsOf(from), ...change, revision: after(from) })),
      journalOf,
    );

  const check = (account: Rules.Placed) =>
    Effect.flatMap(accounts.list, (all) => Effect.fromResult(Rules.checkAccount(account, all)));

  const keepsCashFlow = (isGiven: boolean) =>
    refuseIf(
      isLesser && isGiven,
      () => new BizError.Unsupported({ service: "Lesser", feature: "cash flow" }),
    );

  const posted = Effect.map(
    journals.list,
    Array.filter(({ status }) => status === "posted"),
  );

  /** What was posted to each account. */
  const sums = (isCounted: (journal: Journal.Journal) => boolean) =>
    Effect.map(posted, (all) =>
      Rules.sumsOf(
        Array.flatMap(Array.filter(all, isCounted), (each: Journal.Journal) => each.lines),
      ),
    );
  const sumIn = (id: Account.AccountId, isCounted: (journal: Journal.Journal) => boolean) =>
    Effect.map(sums(isCounted), (all) =>
      Option.getOrElse(HashMap.get(all, id), () => Rules.nothing),
    );

  const checkLines = Effect.fnUntraced(function* (
    lines: ReadonlyArray<Journal.Line>,
    by: "person" | "module",
  ) {
    yield* Effect.fromResult(Rules.checkBalance(lines));
    yield* Effect.fromResult(Rules.checkAccounts(lines, yield* accounts.list, by));
  });

  const write = Effect.fnUntraced(function* (
    entry: Pick<Journal.Journal, "date" | "description" | "lines"> & Partial<Journal.Journal>,
  ) {
    return yield* journals.add(
      new Journal.Journal({
        id: Journal.JournalId.make(yield* journals.nextId),
        companyId: yield* Tenancy.currentCompany,
        number: Option.none(),
        status: "draft",
        currency: AUD,
        source: Option.none(),
        key: Option.none(),
        reversesId: Option.none(),
        postedAt: Option.none(),
        revision: firstRevision,
        ...entry,
      }),
    );
  });

  const takeBack = Effect.fnUntraced(function* (
    journal: Journal.Journal,
    entry: Pick<Journal.Journal, "date"> & Partial<Journal.Journal>,
  ) {
    const isReversed = Array.some(yield* journals.list, ({ reversesId }) =>
      Option.contains(reversesId, journal.id),
    );
    yield* Effect.fromResult(Rules.checkReversal(journal, { on: entry.date, isReversed }));
    return yield* write({
      status: "posted",
      description: journal.description,
      lines: Rules.opposite(journal.lines),
      reversesId: Option.some(journal.id),
      ...entry,
    });
  });

  const recorded = (key: Journal.Key) =>
    Effect.map(
      journals.list,
      Array.findFirst((each) => Option.contains(each.key, key)),
    );

  const findJournals = Effect.fnUntraced(function* (
    { accountIds, keys, sourceIds, reversesIds, ...query }: Journal.JournalQuery,
    request?: Page.Request,
  ) {
    /** Whether a journal has one of the values asked for, if any are. */
    const isOneOf = <V>(has: ReadonlyArray<V>, wanted?: ReadonlyArray<V>) =>
      wanted === undefined || Array.some(wanted, (each) => has.includes(each));
    const rows = Array.filter(
      yield* journals.list,
      ({ status, lines, key, source, reversesId }) =>
        (accountIds === undefined || status === "posted") &&
        isOneOf(
          Array.map(lines, ({ accountId }) => accountId),
          accountIds,
        ) &&
        isOneOf(Option.toArray(key), keys) &&
        isOneOf(
          Array.map(Option.toArray(source), ({ entityId }) => entityId),
          sourceIds,
        ) &&
        isOneOf(Option.toArray(reversesId), reversesIds),
    );
    const page = yield* Effect.fromResult(
      Query.run<JournalRow>(
        Array.map(rows, (journal) => ({ ...fieldsOf(journal), audit: auditOf(false), journal })),
        { ...query, sort: sortOf(query.sort) },
        request,
      ),
    );

    return { ...page, items: Array.map(page.items, ({ journal }) => journalOf(journal)) };
  });

  const closed = <A>(
    decide: (
      books: Period.Books,
      input: A,
    ) => Result.Result<Closing.Extent, BizError.BusinessRuleViolation>,
  ) =>
    Effect.fnUntraced(function* (input: A, revision?: Revision.Revision) {
      const books = yield* loadBooks(revision);
      return yield* saveBooks(books, yield* Effect.fromResult(decide(books, input)));
    });

  const periods: Periods.Implementation = {
    comparesRevisions,
    books: loadBooks(),
    year: ({ on = today } = {}) =>
      Effect.map(loadBooks(), (books) => Closing.yearOn(july, books, on)),
    configure: Effect.fnUntraced(function* ({ latePostings, retainedEarningsId }, revision) {
      const books = yield* loadBooks(revision);
      if (retainedEarningsId !== undefined) {
        yield* Effect.fromResult(
          Closing.checkRetainedEarnings(retainedEarningsId, yield* accounts.list),
        );
      }
      return yield* saveBooks(books, {
        ...(latePostings !== undefined && { latePostings }),
        ...(retainedEarningsId !== undefined && {
          retainedEarningsId: Option.some(retainedEarningsId),
        }),
      });
    }),
    close: closed((books, { to }: Period.UpToInput) => Closing.close(july, books, to)),
    reopen: closed((books, { from }: Period.OnwardInput) => Closing.reopen(july, books, from)),
    lock: closed((books, { to }: Period.UpToInput) => Closing.lock(july, books, to)),
    unlock: closed((books, { from }: Period.OnwardInput) => Closing.unlock(july, books, from)),
    closeYear: Effect.fnUntraced(function* ({ endsOn }, revision) {
      const books = yield* loadBooks(revision);
      const year = yield* Effect.fromResult(Closing.yearToClose(july, books, endsOn));
      const retained = yield* Effect.fromResult(Closing.retainedEarningsOf(books));
      const known = yield* accounts.list;
      yield* Effect.fromResult(Closing.checkRetainedEarnings(retained, known));
      const all = yield* sums(({ date }) => date <= endsOn);
      const totals = Array.flatMap(known, ({ id, kind }) =>
        kind === "income" || kind === "expense"
          ? Array.map(Option.toArray(HashMap.get(all, id)), (sum) => ({ accountId: id, ...sum }))
          : [],
      );
      const lines = Closing.closingLines(totals, retained, AUD);
      const journal = yield* Effect.transposeOption(
        Array.isReadonlyArrayEmpty(lines)
          ? Option.none()
          : Option.some(
              write({
                status: "posted",
                date: endsOn,
                description: `Close of the year to ${endsOn}`,
                lines,
                key: Option.some(`ledger/closes/${endsOn}/${all.pipe(HashMap.size)}`),
                source: Option.some({ entityKind: Period.YEAR, entityId: endsOn }),
              }),
            ),
      );
      return yield* saveBooks(
        books,
        Closing.closeYear(books, {
          ...year,
          closingJournalId: Option.map(journal, ({ id }) => id),
        }),
      );
    }),
    reopenYear: Effect.fnUntraced(function* ({ endsOn }, revision) {
      const books = yield* loadBooks(revision);
      const { year, next } = yield* Effect.fromResult(Closing.reopenYear(books, endsOn));
      if (Option.isSome(year.closingJournalId)) {
        const journal = yield* journals.load(year.closingJournalId.value);
        yield* takeBack(journal, {
          date: endsOn,
          source: journal.source,
          key: Option.some(`${journal.id}/reopened`),
        });
      }
      return yield* saveBooks(books, next);
    }),
  };

  return Layer.mergeAll(
    Layer.effect(Periods.Periods, Periods.make(isLesser ? Periods.unsupported("Lesser") : periods)),
    Layer.effect(
      Accounts.Accounts,
      Accounts.make({
        comparesRevisions,
        create: Effect.fnUntraced(function* (input) {
          yield* refuseIf(
            isLesser && input.isGroup === true,
            () => new BizError.Unsupported({ service: "Lesser", feature: "groups" }),
          );
          yield* keepsCashFlow(input.cashFlow !== undefined);
          const next = new Account.Account({
            id: Account.AccountId.make(yield* accounts.nextId),
            companyId: yield* Tenancy.currentCompany,
            code: input.code,
            name: input.name,
            kind: input.kind,
            parentId: Option.fromUndefinedOr(input.parentId),
            isGroup: input.isGroup ?? false,
            isControl: input.isControl ?? false,
            cashFlow: Option.fromUndefinedOr(input.cashFlow),
            description: Option.fromUndefinedOr(input.description),
            isArchived: false,
            revision: firstRevision,
          });
          yield* check(next);

          return accountOf(yield* accounts.add(next));
        }),
        update: Effect.fnUntraced(function* (id, input, revision) {
          yield* keepsCashFlow(input.cashFlow !== undefined);
          const account = yield* accounts.load(id, revision);
          const next = patched(account, input);
          yield* check(next);
          return yield* saveAccount(account, next);
        }),
        archive: Effect.fnUntraced(function* (id, revision) {
          const account = yield* accounts.load(id, revision);
          const sum = yield* sumIn(id, () => true);
          yield* Effect.fromResult(Rules.checkArchiving(account, yield* accounts.list, sum));
          return yield* saveAccount(account, { isArchived: true });
        }),
        restore: Effect.fnUntraced(function* (id, revision) {
          const account = yield* accounts.load(id, revision);
          yield* check(account);
          return yield* saveAccount(account, { isArchived: false });
        }),
        get: (id) =>
          Effect.map(accounts.load(id), accountOf).pipe(
            Effect.catchTag("ConcurrencyConflict", Effect.die),
          ),
        find: Effect.fnUntraced(function* (query, request) {
          const rows = Array.map(yield* accounts.list, (account) => ({
            ...fieldsOf(account),
            audit: auditOf(account.isArchived),
            account,
          }));
          const page = yield* Effect.fromResult(
            Query.run<AccountRow>(rows, { ...query, sort: sortOf(query.sort) }, request),
          );

          return { ...page, items: Array.map(page.items, ({ account }) => accountOf(account)) };
        }),
      }),
    ),
    Layer.effect(
      Journals.Journals,
      Journals.make({
        comparesRevisions,
        create: ({ date = today, description, lines }) =>
          Effect.map(write({ date, description, lines: Array.map(lines, priced) }), journalOf),
        update: Effect.fnUntraced(function* (id, { lines, ...input }, revision) {
          const journal = yield* journals.load(id, revision);
          yield* expecting(Journal.ENTITY, journal, ["draft"], "update");
          return yield* saveJournal(journal, {
            ...input,
            ...(lines !== undefined && { lines: Array.map(lines, priced) }),
          });
        }),
        post: Effect.fnUntraced(function* (id, caller, revision) {
          const journal = yield* journals.load(id, revision);
          yield* expecting(Journal.ENTITY, journal, ["draft"], "post");
          yield* open(journal.date, caller);
          yield* checkLines(journal.lines, "person");
          return yield* saveJournal(journal, { status: "posted" });
        }),
        cancel: Effect.fnUntraced(function* (id, revision) {
          const journal = yield* journals.load(id, revision);
          yield* expecting(Journal.ENTITY, journal, ["draft"], "cancel");
          return yield* saveJournal(journal, { status: "cancelled" });
        }),
        reverse: Effect.fnUntraced(function* (id, { date = today, ...input }, caller, revision) {
          const journal = yield* journals.load(id, revision);
          yield* expecting(Journal.ENTITY, journal, ["posted"], "reverse");
          yield* refuseIf(Option.isSome(journal.key), () =>
            Rules.violation("recorded-by-module", "The module that recorded it takes it back"),
          );
          yield* open(date, caller);

          return journalOf(yield* takeBack(journal, { date, ...input }));
        }),
        get: (id) =>
          Effect.map(journals.load(id), journalOf).pipe(
            Effect.catchTag("ConcurrencyConflict", Effect.die),
          ),
        find: findJournals,
      }),
    ),
    Layer.effect(
      JournalRecorder.JournalRecorder,
      JournalRecorder.make({
        record: Effect.fnUntraced(function* ({ key, date, description, ...input }) {
          const before = yield* recorded(key);
          if (Option.isSome(before)) return journalOf(before.value);
          const lines = Array.map(input.lines, priced);
          yield* checkLines(lines, "module");

          return journalOf(
            yield* write({
              status: "posted",
              date: yield* openDay(date),
              description,
              lines,
              key: Option.some(key),
              source: Option.fromUndefinedOr(input.source),
            }),
          );
        }),
        retract: Effect.fnUntraced(function* ({ key, retracts, date }) {
          const before = yield* recorded(key);
          if (Option.isSome(before)) return journalOf(before.value);
          const journal = yield* Effect.fromOption(
            yield* recorded(retracts),
            () => new BizError.NotFound({ entity: Journal.ENTITY, id: retracts }),
          );
          const on = latest(yield* openDay(date), journal.date);

          return journalOf(yield* takeBack(journal, { date: on, key: Option.some(key) }));
        }),
      }),
    ),
    Layer.effect(
      FinancialStatements.FinancialStatements,
      FinancialStatements.make({
        today: Effect.succeed(today),
        yearStart: (on) =>
          Effect.map(Effect.orDie(loadBooks()), (books) => Closing.yearOn(july, books, on).from),
        read: Effect.fnUntraced(function* (days) {
          const isClosing = ({ source }: Journal.Journal) =>
            Option.exists(source, ({ entityKind }) => entityKind === Period.YEAR);
          return {
            currency: AUD,
            accounts: yield* accounts.list,
            days: yield* Effect.forEach(
              days,
              Effect.fnUntraced(function* (day) {
                const all = yield* sums(({ date }) => date <= day);
                const closings = yield* sums((each) => each.date <= day && isClosing(each));

                return {
                  day,
                  totals: Array.map(HashMap.toEntries(all), ([accountId, { debit, credit }]) => {
                    const closing = Option.getOrElse(
                      HashMap.get(closings, accountId),
                      () => Rules.nothing,
                    );
                    return {
                      accountId,
                      closing,
                      posted: { debit: debit - closing.debit, credit: credit - closing.credit },
                    };
                  }),
                };
              }),
              { concurrency: 1 },
            ),
          };
        }),
      }),
    ),
    Layer.effect(
      Balances.Balances,
      Balances.make({
        trialBalance: Effect.fnUntraced(function* ({ asAt = today } = {}) {
          const all = yield* sums(({ date }) => date <= asAt);
          const byCode = Array.sortBy(O.mapInput(O.String, ({ code }: Account.Account) => code));
          const rows = Array.flatMap(byCode(yield* accounts.list), ({ id, code, name, kind }) => {
            const { debit, credit } = Rules.net(
              Option.getOrElse(HashMap.get(all, id), () => Rules.nothing),
            );
            return debit === credit ? [] : [{ accountId: id, code, name, kind, debit, credit }];
          });

          const { debit, credit } = Array.reduce(rows, Rules.nothing, Rules.plus);
          return {
            companyId: yield* Tenancy.currentCompany,
            asAt,
            rows: Array.map(rows, (row) => ({
              ...row,
              debit: Money.fromMinorUnits(row.debit, AUD),
              credit: Money.fromMinorUnits(row.credit, AUD),
            })),
            debit: Money.fromMinorUnits(debit, AUD),
            credit: Money.fromMinorUnits(credit, AUD),
          };
        }),
        byDimension: Effect.fnUntraced(function* ({ dimension, from, to = today }) {
          const lines = Array.flatMap(
            Array.filter(
              yield* posted,
              ({ date, source }) =>
                (from === undefined || date >= from) &&
                date <= to &&
                !Option.exists(source, ({ entityKind }) => entityKind === Period.YEAR),
            ),
            (each: Journal.Journal) => each.lines,
          );
          const all = Array.map(HashMap.toEntries(Rules.sumsOf(lines)), ([accountId, sum]) => ({
            accountId,
            ...sum,
          }));
          const valueIds = Array.dedupe(
            Array.flatMap(lines, ({ dimensions }) =>
              Option.toArray(Record.get(dimensions, dimension)),
            ),
          ).toSorted();
          const valued = Array.flatMap(valueIds, (valueId) =>
            Array.map(
              HashMap.toEntries(
                Rules.sumsOf(
                  Array.filter(lines, ({ dimensions }) => dimensions[dimension] === valueId),
                ),
              ),
              ([accountId, sum]) => ({ accountId, valueId: Option.some(valueId), ...sum }),
            ),
          );
          const rows = Rules.byValue(all, valued);

          return {
            companyId: yield* Tenancy.currentCompany,
            dimension,
            from: Option.fromUndefinedOr(from),
            to,
            rows: Array.flatMap(
              Array.sortBy(O.mapInput(O.String, ({ code }: Account.Account) => code))(
                yield* accounts.list,
              ),
              ({ id, code, name, kind }) =>
                Array.map(
                  Array.filter(
                    rows,
                    ({ accountId, debit, credit }) => accountId === id && debit !== credit,
                  ),
                  ({ valueId, ...valuedSums }) => {
                    const { debit, credit } = Rules.net(valuedSums);
                    return {
                      accountId: id,
                      code,
                      name,
                      kind,
                      valueId,
                      debit: Money.fromMinorUnits(debit, AUD),
                      credit: Money.fromMinorUnits(credit, AUD),
                    };
                  },
                ),
            ),
          };
        }),
        activity: Effect.fnUntraced(function* (accountId, input = {}) {
          yield* accounts.load(accountId).pipe(Effect.catchTag("ConcurrencyConflict", Effect.die));
          const { from = CalendarDate.CalendarDate.make("0001-01-01"), limit, cursor } = input;
          const { to = CalendarDate.CalendarDate.make("9999-12-31") } = input;
          const page = yield* findJournals(
            {
              accountIds: [accountId],
              range: { date: { gte: from, lte: to } },
              sort: [{ field: "date" }],
            },
            { ...(limit !== undefined && { limit }), ...(cursor !== undefined && { cursor }) },
          );

          return {
            accountId,
            opening: Rules.balanceOf(yield* sumIn(accountId, ({ date }) => date < from), AUD),
            closing: Rules.balanceOf(yield* sumIn(accountId, ({ date }) => date <= to), AUD),
            entries: Array.map(page.items, ({ id, lines, number, date, description, source }) => {
              const { debit, credit } = Option.getOrElse(
                HashMap.get(Rules.sumsOf(lines), accountId),
                () => Rules.nothing,
              );
              return {
                journalId: id,
                number,
                date,
                description,
                source,
                debit: Money.fromMinorUnits(debit, AUD),
                credit: Money.fromMinorUnits(credit, AUD),
              };
            }),
            nextCursor: page.nextCursor,
          };
        }),
      }),
    ),
  );
});

/** The ledger's services, in memory. */
export const layerMemory = (options: Options = { isLesser: false }) => Layer.unwrap(make(options));

/** The account mapping, in memory. */
export const layerMappings = Layer.effect(
  AccountMappings.AccountMappings,
  Effect.gen(function* () {
    const all = yield* Ref.make(HashMap.empty<Tenancy.CompanyId, AccountMapping.AccountMapping>());
    const mapping = Effect.zipWith(Tenancy.currentCompany, Ref.get(all), (companyId, each) =>
      Option.getOrElse(
        HashMap.get(each, companyId),
        () => new AccountMapping.AccountMapping({ companyId, rules: [], revision: firstRevision }),
      ),
    );
    return yield* AccountMappings.make({
      comparesRevisions: true,
      mapping,
      change: Effect.fnUntraced(function* (decide, revision) {
        const before = yield* mapping;
        yield* refuseIf(
          revision !== undefined && !Option.contains(before.revision, revision),
          () =>
            new BizError.ConcurrencyConflict({
              entity: AccountMapping.ENTITY,
              id: before.companyId,
              expected: `${revision}`,
              actual: Option.getOrElse(before.revision, () => "none"),
            }),
        );
        const next = new AccountMapping.AccountMapping({
          companyId: before.companyId,
          rules: yield* Effect.fromResult(decide(before.rules)),
          revision: after(before),
        });
        yield* Ref.update(all, HashMap.set(next.companyId, next));

        return next;
      }),
    });
  }),
);
