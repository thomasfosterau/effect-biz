/** Journals, over the repositories: those that people write, and those that modules record. */

import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Audit from "../../../Audit.js";
import * as BizError from "../../../BizError.js";
import type * as CalendarDate from "../../../CalendarDate.js";
import * as Company from "../../../Company.js";
import * as Currency from "../../../Currency.js";
import * as EventRecorder from "../../../EventRecorder.js";
import * as ExchangeRate from "../../../ExchangeRate.js";
import * as Id from "../../../Id.js";
import { fieldsOf } from "../../../internal/copying.js";
import {
  changer,
  documents,
  expecting,
  happened,
  refuseIf,
  todayAt,
} from "../../../internal/service.js";
import * as NumberSequence from "../../../NumberSequence.js";
import * as Rounding from "../../../Rounding.js";
import * as Tenancy from "../../../Tenancy.js";
import * as UnitOfWork from "../../../UnitOfWork.js";
import * as Journal from "../../Journal.js";
import * as JournalEvent from "../../JournalEvent.js";
import type * as JournalRecorder from "../../JournalRecorder.js";
import type * as Journals from "../../Journals.js";
import * as Rules from "../../Rules.js";
import * as AccountRepository from "../AccountRepository.js";
import * as JournalRepository from "../JournalRepository.js";
import { accountOf, isOwn as isOwnAccount } from "./accounts.js";
import { loader, revisionOf, sortOf } from "./rows.js";

const isOwn = Schema.is(JournalRepository.RowId);

const journalOf = (row: JournalRepository.Row): Journal.Journal =>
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

/** What both services are made with: how a journal is priced, checked, posted and taken back. */
const books = Effect.map(
  Effect.all(
    {
      repository: Effect.service(JournalRepository.JournalRepository),
      accounts: Effect.service(AccountRepository.AccountRepository),
      companies: Effect.service(Company.CompanyRepository),
      numbers: Effect.service(NumberSequence.NumberSequences),
      rates: Effect.service(ExchangeRate.ExchangeRates),
      unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
      recorder: Effect.service(EventRecorder.EventRecorder),
      ids: Effect.service(Id.IdGenerator),
    },
    { concurrency: 1 },
  ),
  ({ repository, accounts, companies, numbers, rates, unitOfWork, recorder, ids }) => {
    const store = documents<JournalRepository.Row, Journal.JournalId>(
      Journal.ENTITY,
      repository,
      recorder,
    );
    const newId = Effect.provideService(Id.generate(JournalRepository.RowId), Id.IdGenerator, ids);

    /** A line in the base currency, with what it was in its own. */
    const priced = Effect.fnUntraced(function* (
      { baseCurrency, rounding }: Company.Company,
      on: CalendarDate.CalendarDate,
      { accountId, side, amount, rate: named, base, memo }: Journal.LineInput,
      index: number,
    ) {
      const line = { accountId, side, memo: Option.fromUndefinedOr(memo) };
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
      Effect.forEach(lines, (line, index) => priced(company, on, line, index), { concurrency: 1 });

    const checkAccounts = Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      lines: ReadonlyArray<Journal.Line>,
      by: "person" | "module",
    ) {
      const named = Arr.filter(
        Arr.map(lines, ({ accountId }) => accountId),
        isOwnAccount,
      );
      const known = Arr.filter(
        yield* accounts.getMany(Arr.dedupe(named)),
        (each) => each.companyId === companyId,
      );
      yield* Effect.fromResult(Rules.checkAccounts(lines, Arr.map(known, accountOf), by));
    });

    /** Refuses what cannot be in the ledger for good. */
    const checkEntry = Effect.fnUntraced(function* (
      { id, baseCurrency }: Company.Company,
      lines: ReadonlyArray<Journal.Line>,
      by: "person" | "module",
    ) {
      yield* refuseIf(
        Arr.some(lines, ({ amount }) => amount.currency !== baseCurrency),
        () =>
          Rules.violation("other-currency", "A journal is in the company's base currency", {
            currency: baseCurrency,
          }),
      );
      yield* Effect.fromResult(Rules.checkBalance(lines));
      yield* checkAccounts(id, lines, by);
    });

    /** Posts a new journal, all at once. */
    const enter = Effect.fnUntraced(function* (
      company: Company.Company,
      entry: Entry,
      by: "person" | "module",
    ) {
      yield* checkEntry(company, entry.lines, by);
      const next = new JournalRepository.Row({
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

    /** Posts the opposite of a posted journal. */
    const takeBack = Effect.fnUntraced(function* (
      company: Company.Company,
      journal: JournalRepository.Row,
      entry: Pick<Entry, "date" | "description" | "source" | "key">,
      by: "person" | "module",
    ) {
      const { items } = yield* repository
        .find({ reversesIds: [journal.id] }, { limit: 1 })
        .pipe(Effect.catchTag("ValidationError", Effect.die));
      yield* Effect.fromResult(
        Rules.checkReversal(journal, {
          on: entry.date,
          isReversed: Arr.isReadonlyArrayNonEmpty(items),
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
      store,
      newId,
      pricedLines,
      checkAccounts,
      checkEntry,
      enter,
      takeBack,
    };
  },
);

type Dependencies = Effect.Services<typeof books>;

/** What `Journals` calls. */
export const journals: Effect.Effect<Journals.Implementation, never, Dependencies> = Effect.map(
  books,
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
            const next = new JournalRepository.Row({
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
            const next = new JournalRepository.Row({
              ...fieldsOf(journal),
              date,
              description,
              lines,
              // The lines that stay say what they are in, and posting checks them.
              currency: input.lines === undefined ? journal.currency : company.baseCurrency,
            });
            return { next, events: [happened(JournalEvent.Updated, JournalEvent.payloadOf(next))] };
          }),
        ).pipe(Effect.map(journalOf));
      }),
      post: Effect.fnUntraced(function* (id, revision) {
        const companyId = yield* Tenancy.currentCompany;
        return yield* change(
          load(companyId, id, revision),
          Effect.fnUntraced(function* (journal, company) {
            yield* expecting(Journal.ENTITY, journal, ["draft"], "post");
            yield* checkEntry(company, journal.lines, "person");
            const next = new JournalRepository.Row({
              ...fieldsOf(journal),
              number: Option.some(yield* numbers.next(company.id, Journal.documentType)),
              status: "posted",
              currency: company.baseCurrency,
              postedAt: Option.some(yield* DateTime.now),
            });
            return { next, events: [happened(JournalEvent.Posted, JournalEvent.payloadOf(next))] };
          }),
        ).pipe(Effect.map(journalOf));
      }),
      cancel: Effect.fnUntraced(function* (id, revision) {
        const companyId = yield* Tenancy.currentCompany;
        return yield* change(
          load(companyId, id, revision),
          Effect.fnUntraced(function* (journal) {
            yield* expecting(Journal.ENTITY, journal, ["draft"], "cancel");
            const next = new JournalRepository.Row({ ...fieldsOf(journal), status: "cancelled" });
            return {
              next,
              events: [happened(JournalEvent.Cancelled, JournalEvent.payloadOf(next))],
            };
          }),
        ).pipe(Effect.map(journalOf));
      }),
      reverse: Effect.fnUntraced(function* (id, input = {}, revision) {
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
            return yield* takeBack(
              company,
              journal,
              {
                date: input.date ?? latest(yield* todayAt(company), journal.date),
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
              accountIds: Arr.filter(query.accountIds, isOwnAccount),
            }),
            ...(query.reversesIds !== undefined && {
              reversesIds: Arr.filter(query.reversesIds, isOwn),
            }),
          },
          request,
        );
        return { ...page, items: Arr.map(page.items, journalOf) };
      }),
    };
  },
);

/** What `JournalRecorder` calls. */
export const recorder: Effect.Effect<JournalRecorder.Implementation, never, Dependencies> =
  Effect.map(books, ({ repository, companies, unitOfWork, pricedLines, enter, takeBack }) => {
    /** What a module recorded by a key. */
    const recorded = (companyId: Tenancy.CompanyId, key: Journal.Key) =>
      repository.find({ eq: { companyId }, keys: [key] }, { limit: 1 }).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.map(({ items }) => Arr.head(items)),
      );

    /** Records something once. */
    const once = <E, R>(
      key: Journal.Key,
      enterIt: (company: Company.Company) => Effect.Effect<JournalRepository.Row, E, R>,
    ) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const companyId = yield* Tenancy.currentCompany;
          const before = yield* recorded(companyId, key);
          return journalOf(
            Option.isSome(before) ? before.value : yield* enterIt(yield* companies.get(companyId)),
          );
        }),
      );

    return {
      record: (input) =>
        once(
          input.key,
          Effect.fnUntraced(function* (company) {
            const { date, description, key } = input;
            const lines = yield* pricedLines(company, date, input.lines);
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
                date: input.date,
                description: input.description ?? journal.description,
                source: Option.orElse(Option.fromUndefinedOr(input.source), () => journal.source),
                key: Option.some(input.key),
              },
              "module",
            );
          }),
        ),
    };
  });
