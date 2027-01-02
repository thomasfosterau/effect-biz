/** Journals, over the repositories: those that people write, and those that modules record. */

import {
  changer,
  documents,
  expecting,
  fieldsOf,
  happened,
  refuseIf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import * as Closing from "@thomasfosterau/effect-biz/ledger/Closing";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as JournalEvent from "@thomasfosterau/effect-biz/ledger/JournalEvent";
import type * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import type * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import { accountOf, isOwn as isOwnAccount } from "./accounts.js";
import { booksOf, loader, revisionOf, sortOf } from "./rows.js";
import type { Stores } from "./stores.js";
import { JournalRow, JournalRowId } from "./tables.js";

const isOwn = Schema.is(JournalRowId);

const journalOf = (row: JournalRow): Journal.Journal =>
  new Journal.Journal({
    ...Struct.omit(row, ["audit"]),
    revision: Option.some(revisionOf(row)),
  });

/** What a new journal is made of, beside who posts it and when. */
type Entry = Pick<
  Journal.Journal,
  "date" | "description" | "lines" | "source" | "key" | "reversesId"
>;

const latest = O.max<CalendarDate.CalendarDate>(O.String);

/** What the services that post are made with: how a journal is priced, checked, posted and taken back. */
export const posting = ({ accounts, journals: repository, books }: Stores) =>
  Effect.map(
    Effect.all(
      {
        companies: Effect.service(Company.CompanyRepository),
        numbers: Effect.service(NumberSequence.NumberSequences),
        rates: Effect.service(ExchangeRate.ExchangeRates),
        unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
        recorder: Effect.service(EventRecorder.EventRecorder),
        ids: Effect.service(Id.IdGenerator),
      },
      { concurrency: 1 },
    ),
    ({ companies, numbers, rates, unitOfWork, recorder, ids }) => {
      const store = documents<JournalRow, Journal.JournalId>(Journal.ENTITY, repository, recorder);
      const newId = Effect.provideService(Id.generate(JournalRowId), Id.IdGenerator, ids);

      /** A line in the base currency, with what it was in its own. */
      const priced = Effect.fnUntraced(function* (
        { baseCurrency, rounding }: Company.Company,
        on: CalendarDate.CalendarDate,
        { accountId, side, amount, rate: named, base, dimensions, memo }: Journal.LineInput,
        index: number,
      ) {
        const line = {
          accountId,
          side,
          dimensions: dimensions ?? DimensionSet.empty,
          memo: Option.fromUndefinedOr(memo),
        };
        if (amount.currency === baseCurrency) {
          yield* refuseIf(named !== undefined || base !== undefined, () =>
            BizError.invalid(
              ["lines", index, "amount"],
              "An amount in the base currency has no rate and no other amount",
            ),
          );
          return { ...line, amount, original: Option.none() };
        }
        const rate = named ?? (yield* rates.rate({ from: amount.currency, to: baseCurrency, on }));
        yield* refuseIf(rate.from !== amount.currency || rate.to !== baseCurrency, () =>
          BizError.invalid(
            ["lines", index, "rate"],
            `Not a rate from ${amount.currency} to ${baseCurrency}`,
          ),
        );
        yield* refuseIf(base !== undefined && base.currency !== baseCurrency, () =>
          BizError.invalid(["lines", index, "base"], `Not in ${baseCurrency}`),
        );

        const policy = new Rounding.RoundingPolicy({
          mode: rounding.mode,
          scale: Currency.minorUnits(baseCurrency),
        });
        return {
          ...line,
          amount: base ?? (yield* Effect.fromResult(ExchangeRate.convert(amount, rate, policy))),
          original: Option.some({ amount, rate }),
        };
      });

      const pricedLines = (
        company: Company.Company,
        on: CalendarDate.CalendarDate,
        lines: ReadonlyArray<Journal.LineInput>,
      ): Effect.Effect<
        ReadonlyArray<Journal.Line>,
        BizError.ValidationError | BizError.BusinessRuleViolation | BizError.Unavailable,
        Tenancy.TenantContext
      > =>
        Effect.forEach(lines, (line, index) => priced(company, on, line, index), {
          concurrency: 1,
        });

      /** The company's accounts among some. */
      const knownAmong = Effect.fnUntraced(function* (
        companyId: Tenancy.CompanyId,
        named: ReadonlyArray<Account.AccountId>,
      ) {
        const known = yield* accounts.getMany(Array.dedupe(Array.filter(named, isOwnAccount)));

        return Array.map(
          Array.filter(known, (each) => each.companyId === companyId),
          accountOf,
        );
      });

      const checkAccounts = Effect.fnUntraced(function* (
        companyId: Tenancy.CompanyId,
        lines: ReadonlyArray<Journal.Line>,
        by: "person" | "module",
      ) {
        const known = yield* knownAmong(
          companyId,
          Array.map(lines, ({ accountId }) => accountId),
        );
        yield* Effect.fromResult(Rules.checkAccounts(lines, known, by));
      });

      /** Refuses what cannot be in the ledger for good. */
      const checkEntry = Effect.fnUntraced(function* (
        { id, baseCurrency }: Company.Company,
        lines: ReadonlyArray<Journal.Line>,
        by: "person" | "module",
      ) {
        yield* refuseIf(
          Array.some(lines, ({ amount }) => amount.currency !== baseCurrency),
          () =>
            Rules.violation("other-currency", "A journal is in the company's base currency", {
              currency: baseCurrency,
            }),
        );
        yield* Effect.fromResult(Rules.checkBalance(lines));
        yield* checkAccounts(id, lines, by);
      });

      /** Refuses to post by hand on a day that takes nothing from the caller. */
      const checkOpen = Effect.fnUntraced(function* (
        companyId: Tenancy.CompanyId,
        date: CalendarDate.CalendarDate,
        caller: Journals.Caller,
      ) {
        yield* Effect.fromResult(
          Closing.checkOpen(booksOf(yield* books.hold(companyId)), date, caller),
        );
      });

      /** The day that a module's posting counts on. */
      const openDay = Effect.fnUntraced(function* (
        companyId: Tenancy.CompanyId,
        date: CalendarDate.CalendarDate,
      ) {
        return yield* Effect.fromResult(
          Closing.openDay(booksOf(yield* books.hold(companyId)), date),
        );
      });

      /** Posts a new journal that was checked, all at once. */
      const insertPosted = Effect.fnUntraced(function* (company: Company.Company, entry: Entry) {
        const next = new JournalRow({
          ...entry,
          id: yield* newId,
          companyId: company.id,
          number: Option.some(yield* numbers.next(company.id, Journal.documentType)),
          status: "posted",
          currency: company.baseCurrency,
          postedAt: Option.some(yield* DateTime.now),
          audit: yield* Audit.created,
        });
        return yield* store.insert({
          next,
          events: [happened(JournalEvent.Posted, JournalEvent.payloadOf(next))],
        });
      });

      /** Checks a new journal, and posts it. */
      const enter = Effect.fnUntraced(function* (
        company: Company.Company,
        entry: Entry,
        by: "person" | "module",
      ) {
        yield* checkEntry(company, entry.lines, by);
        return yield* insertPosted(company, entry);
      });

      /** Posts the opposite of a posted journal. */
      const takeBack = Effect.fnUntraced(function* (
        company: Company.Company,
        journal: JournalRow,
        entry: Pick<Entry, "date" | "description" | "source" | "key">,
        by: "person" | "module",
      ) {
        const { items } = yield* repository
          .find({ reversesIds: [journal.id] }, { limit: 1 })
          .pipe(Effect.catchTag("ValidationError", Effect.die));
        yield* Effect.fromResult(
          Rules.checkReversal(journal, {
            on: entry.date,
            isReversed: Array.isReadonlyArrayNonEmpty(items),
          }),
        );
        return yield* enter(
          company,
          { ...entry, lines: Rules.opposite(journal.lines), reversesId: Option.some(journal.id) },
          by,
        );
      });

      return {
        repository,
        companies,
        numbers,
        unitOfWork,
        recorder,
        store,
        newId,
        pricedLines,
        knownAmong,
        checkAccounts,
        checkEntry,
        checkOpen,
        openDay,
        insertPosted,
        enter,
        takeBack,
      };
    },
  );

type Dependencies = Effect.Services<ReturnType<typeof posting>>;

/** What `Journals` calls. */
export const journals = (
  stores: Stores,
): Effect.Effect<Journals.Implementation, never, Dependencies> =>
  Effect.map(
    posting(stores),
    ({
      repository,
      companies,
      numbers,
      unitOfWork,
      store,
      newId,
      pricedLines,
      checkAccounts,
      checkEntry,
      checkOpen,
      takeBack,
    }) => {
      const load = loader(Journal.ENTITY, repository, isOwn);
      const change = changer(store, companies, unitOfWork);
      return {
        comparesRevisions: true,
        create: Effect.fnUntraced(function* (input) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              const company = yield* companies.get(companyId);
              const date = input.date ?? (yield* todayAt(company));
              const lines = yield* pricedLines(company, date, input.lines);
              yield* checkAccounts(companyId, lines, "person");
              const next = new JournalRow({
                id: yield* newId,
                companyId,
                number: Option.none(),
                status: "draft",
                date,
                description: input.description,
                currency: company.baseCurrency,
                lines,
                source: Option.none(),
                key: Option.none(),
                reversesId: Option.none(),
                postedAt: Option.none(),
                audit: yield* Audit.created,
              });
              return yield* store.insert({
                next,
                events: [happened(JournalEvent.Created, JournalEvent.payloadOf(next))],
              });
            }),
          ).pipe(Effect.map(journalOf));
        }),
        update: Effect.fnUntraced(function* (id, input, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* change(
            load(companyId, id, revision),
            Effect.fnUntraced(function* (journal, company) {
              yield* expecting(Journal.ENTITY, journal, ["draft"], "update");
              const { date = journal.date, description = journal.description } = input;
              const lines =
                input.lines === undefined
                  ? journal.lines
                  : yield* pricedLines(company, date, input.lines);
              yield* checkAccounts(company.id, lines, "person");

              const next = new JournalRow({
                ...fieldsOf(journal),
                date,
                description,
                lines,
                // The lines that stay say what they are in, and posting checks them.
                currency: input.lines === undefined ? journal.currency : company.baseCurrency,
              });
              return {
                next,
                events: [happened(JournalEvent.Updated, JournalEvent.payloadOf(next))],
              };
            }),
          ).pipe(Effect.map(journalOf));
        }),
        post: Effect.fnUntraced(function* (id, caller, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* change(
            load(companyId, id, revision),
            Effect.fnUntraced(function* (journal, company) {
              yield* expecting(Journal.ENTITY, journal, ["draft"], "post");
              yield* checkOpen(company.id, journal.date, caller);
              yield* checkEntry(company, journal.lines, "person");
              const next = new JournalRow({
                ...fieldsOf(journal),
                number: Option.some(yield* numbers.next(company.id, Journal.documentType)),
                status: "posted",
                currency: company.baseCurrency,
                postedAt: Option.some(yield* DateTime.now),
              });

              return {
                next,
                events: [happened(JournalEvent.Posted, JournalEvent.payloadOf(next))],
              };
            }),
          ).pipe(Effect.map(journalOf));
        }),
        cancel: Effect.fnUntraced(function* (id, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* change(
            load(companyId, id, revision),
            Effect.fnUntraced(function* (journal) {
              yield* expecting(Journal.ENTITY, journal, ["draft"], "cancel");

              const next = new JournalRow({ ...fieldsOf(journal), status: "cancelled" });
              return {
                next,
                events: [happened(JournalEvent.Cancelled, JournalEvent.payloadOf(next))],
              };
            }),
          ).pipe(Effect.map(journalOf));
        }),
        reverse: Effect.fnUntraced(function* (id, input, caller, revision) {
          const companyId = yield* Tenancy.currentCompany;
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              const journal = yield* load(companyId, id, revision);
              yield* expecting(Journal.ENTITY, journal, ["posted"], "reverse");
              yield* refuseIf(Option.isSome(journal.key), () =>
                Rules.violation(
                  "recorded-by-module",
                  "The module that recorded a journal takes it back",
                  {
                    journalId: id,
                  },
                ),
              );
              const company = yield* companies.get(journal.companyId);
              const date = input.date ?? latest(yield* todayAt(company), journal.date);
              yield* checkOpen(company.id, date, caller);
              return yield* takeBack(
                company,
                journal,
                {
                  date,
                  description: input.description ?? journal.description,
                  source: Option.none(),
                  key: Option.none(),
                },
                "person",
              ).pipe(Tenancy.withCompany(company.id));
            }),
          ).pipe(Effect.map(journalOf));
        }),
        get: Effect.fnUntraced(function* (id) {
          const companyId = yield* Tenancy.currentCompany;

          return journalOf(
            yield* load(companyId, id).pipe(Effect.catchTag("ConcurrencyConflict", Effect.die)),
          );
        }),
        find: Effect.fnUntraced(function* (query, request) {
          const companyId = yield* Tenancy.currentCompany;
          const page = yield* repository.find(
            {
              ...query,
              eq: { ...query.eq, companyId },
              sort: sortOf(query.sort),
              // An id that is not one of this store's is of nothing in it.
              ...(query.accountIds !== undefined && {
                accountIds: Array.filter(query.accountIds, isOwnAccount),
              }),
              ...(query.reversesIds !== undefined && {
                reversesIds: Array.filter(query.reversesIds, isOwn),
              }),
            },
            request,
          );

          return { ...page, items: Array.map(page.items, journalOf) };
        }),
      };
    },
  );

/** What `JournalRecorder` calls. */
export const recorder = (
  stores: Stores,
): Effect.Effect<JournalRecorder.Implementation, never, Dependencies> =>
  Effect.map(
    posting(stores),
    ({ repository, companies, unitOfWork, pricedLines, openDay, enter, takeBack }) => {
      /** What a module recorded by a key. */
      const recorded = (companyId: Tenancy.CompanyId, key: Journal.Key) =>
        repository.find({ eq: { companyId }, keys: [key] }, { limit: 1 }).pipe(
          Effect.catchTag("ValidationError", Effect.die),
          Effect.map(({ items }) => Array.head(items)),
        );

      /** Records something once. */
      const once = <E, R>(
        key: Journal.Key,
        enterIt: (company: Company.Company) => Effect.Effect<JournalRow, E, R>,
      ) =>
        UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const companyId = yield* Tenancy.currentCompany;
            const before = yield* recorded(companyId, key);

            return journalOf(
              Option.isSome(before)
                ? before.value
                : yield* enterIt(yield* companies.get(companyId)),
            );
          }),
        );

      return {
        record: (input) =>
          once(
            input.key,
            Effect.fnUntraced(function* (company) {
              const { description, key } = input;
              // It is converted at the rate of its own day, whichever day it counts on.
              const lines = yield* pricedLines(company, input.date, input.lines);
              const date = yield* openDay(company.id, input.date);
              const source = Option.fromUndefinedOr(input.source);
              return yield* enter(
                company,
                {
                  date,
                  description,
                  lines,
                  source,
                  key: Option.some(key),
                  reversesId: Option.none(),
                },
                "module",
              );
            }),
          ),
        retract: (input) =>
          once(
            input.key,
            Effect.fnUntraced(function* (company) {
              const journal = yield* Effect.flatMap(recorded(company.id, input.retracts), (found) =>
                Effect.fromOption(
                  found,
                  () => new BizError.NotFound({ entity: Journal.ENTITY, id: input.retracts }),
                ),
              );
              return yield* takeBack(
                company,
                journal,
                {
                  date: latest(yield* openDay(company.id, input.date), journal.date),
                  description: input.description ?? journal.description,
                  source: Option.orElse(Option.fromUndefinedOr(input.source), () => journal.source),
                  key: Option.some(input.key),
                },
                "module",
              );
            }),
          ),
      };
    },
  );
