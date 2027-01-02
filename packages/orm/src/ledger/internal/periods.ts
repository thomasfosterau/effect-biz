/** What a company closes of its ledger, over the repositories. */

import { fieldsOf, happened, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as Closing from "@thomasfosterau/effect-biz/ledger/Closing";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Period from "@thomasfosterau/effect-biz/ledger/Period";
import * as PeriodEvent from "@thomasfosterau/effect-biz/ledger/PeriodEvent";
import type * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import type * as Revision from "@thomasfosterau/effect-biz/Revision";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import type * as Result from "effect/Result";
import { totalsIn } from "./balances.js";
import { posting } from "./journals.js";
import { booksOf, closingKeys, loader } from "./rows.js";
import type { Stores } from "./stores.js";
import { BooksRow } from "./tables.js";

type Happened = ReturnType<typeof happened>;

type Ruled<A> = Result.Result<A, BizError.BusinessRuleViolation>;

/** What `Periods` calls. */
export const periods = (
  stores: Stores,
): Effect.Effect<Periods.Implementation, never, Effect.Services<ReturnType<typeof posting>>> =>
  Effect.map(
    posting(stores),
    ({ companies, recorder, unitOfWork, repository, newId, knownAmong, insertPosted }) => {
      const { accounts, books, journals } = stores;
      const load = loader(Period.ENTITY, books, () => true);
      const totals = totalsIn(journals);

      /** Decides on the current company's books, and stores them with what happened. */
      const changed = <E, R>(
        decide: (
          books: Period.Books,
          company: Company.Company,
        ) => Effect.Effect<{ readonly to: Partial<Period.Books>; readonly event: Happened }, E, R>,
        revision?: Revision.Revision,
      ) =>
        UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const companyId = yield* Tenancy.currentCompany;
            const row = yield* load(companyId, companyId, revision);
            const { to, event } = yield* decide(booksOf(row), yield* companies.get(companyId));
            const next = new BooksRow({ ...fieldsOf(row), ...to });
            if (Equal.equals(next, row)) return booksOf(row);
            const stored = yield* books.update(next);
            const { version } = stored.audit;
            yield* recorder.record(event({ kind: Period.ENTITY, id: companyId, version }));

            return booksOf(stored);
          }),
        );

      /** A command that only moves what is closed or locked. */
      const moved =
        <Input>(
          rule: (
            start: Company.FiscalYearStart,
            books: Period.Books,
            input: Input,
          ) => Ruled<Closing.Extent>,
          eventOf: (companyId: Tenancy.CompanyId, input: Input) => Happened,
        ) =>
        (input: Input, revision?: Revision.Revision) =>
          changed(
            (current, { id, fiscalYearStart }) =>
              Effect.map(Effect.fromResult(rule(fiscalYearStart, current, input)), (to) => ({
                to,
                event: eventOf(id, input),
              })),
            revision,
          );

      const checkRetainedEarnings = Effect.fnUntraced(function* (
        companyId: Tenancy.CompanyId,
        accountId: Parameters<typeof Closing.checkRetainedEarnings>[0],
      ) {
        const known = yield* knownAmong(companyId, [accountId]);
        yield* Effect.fromResult(Closing.checkRetainedEarnings(accountId, known));
      });

      /** What is in each income and expense account at the end of a day. */
      const profitAndLoss = Effect.fnUntraced(function* (
        company: Company.Company,
        to: CalendarDate.CalendarDate,
      ) {
        const all = yield* totals(company, { to });
        const known = yield* accounts.getMany(Array.map(all, ({ accountId }) => accountId));

        const nominal = HashSet.fromIterable<string>(
          Array.map(
            Array.filter(known, ({ kind }) => kind === "income" || kind === "expense"),
            ({ id }) => id,
          ),
        );
        return Array.filter(all, ({ accountId }) => HashSet.has(nominal, accountId));
      });

      return {
        comparesRevisions: true,
        books: Effect.map(Effect.flatMap(Tenancy.currentCompany, books.get), booksOf),
        year: Effect.fnUntraced(function* ({ on } = {}) {
          const company = yield* companies.get(yield* Tenancy.currentCompany);
          const current = booksOf(yield* books.get(company.id));

          return Closing.yearOn(company.fiscalYearStart, current, on ?? (yield* todayAt(company)));
        }),
        configure: ({ latePostings, retainedEarningsId }, revision) =>
          changed(
            Effect.fnUntraced(function* (_, { id }) {
              if (retainedEarningsId !== undefined) {
                yield* checkRetainedEarnings(id, retainedEarningsId);
              }

              return {
                to: {
                  ...(latePostings !== undefined && { latePostings }),
                  ...(retainedEarningsId !== undefined && {
                    retainedEarningsId: Option.some(retainedEarningsId),
                  }),
                },
                event: happened(PeriodEvent.Configured, { companyId: id }),
              };
            }),
            revision,
          ),
        close: moved(
          (start, current, { to }: Period.UpToInput) => Closing.close(start, current, to),
          (companyId, { to }) => happened(PeriodEvent.Closed, { companyId, to }),
        ),
        reopen: moved(
          (start, current, { from }: Period.OnwardInput) => Closing.reopen(start, current, from),
          (companyId, { from }) => happened(PeriodEvent.Reopened, { companyId, from }),
        ),
        lock: moved(
          (start, current, { to }: Period.UpToInput) => Closing.lock(start, current, to),
          (companyId, { to }) => happened(PeriodEvent.Locked, { companyId, to }),
        ),
        unlock: moved(
          (start, current, { from }: Period.OnwardInput) => Closing.unlock(start, current, from),
          (companyId, { from }) => happened(PeriodEvent.Unlocked, { companyId, from }),
        ),
        closeYear: ({ endsOn }, revision) =>
          changed(
            Effect.fnUntraced(function* (current, company) {
              const year = yield* Effect.fromResult(
                Closing.yearToClose(company.fiscalYearStart, current, endsOn),
              );
              const retained = yield* Effect.fromResult(Closing.retainedEarningsOf(current));
              yield* checkRetainedEarnings(company.id, retained);
              yield* books.settle(yield* books.hold(company.id), endsOn);
              const lines = Closing.closingLines(
                yield* profitAndLoss(company, endsOn),
                retained,
                company.baseCurrency,
              );
              yield* Array.isReadonlyArrayEmpty(lines)
                ? Effect.void
                : Effect.fromResult(Rules.checkBalance(lines));
              const journal = yield* Effect.transposeOption(
                Array.isReadonlyArrayEmpty(lines)
                  ? Option.none()
                  : Option.some(
                      insertPosted(company, {
                        date: endsOn,
                        description: `Close of the year to ${endsOn}`,
                        lines,
                        source: Option.some({ entityKind: Period.YEAR, entityId: endsOn }),
                        key: Option.some(`${closingKeys.closes}${endsOn}/${yield* newId}`),
                        reversesId: Option.none(),
                      }),
                    ),
              );

              const closingJournalId: Option.Option<Journal.JournalId> = Option.map(
                journal,
                ({ id }) => id,
              );
              return {
                to: Closing.closeYear(current, { ...year, closingJournalId }),
                event: happened(PeriodEvent.YearClosed, {
                  companyId: company.id,
                  ...year,
                  journalId: closingJournalId,
                }),
              };
            }),
            revision,
          ),
        reopenYear: ({ endsOn }, revision) =>
          changed(
            Effect.fnUntraced(function* (current, company) {
              const { year, next } = yield* Effect.fromResult(Closing.reopenYear(current, endsOn));
              yield* books.hold(company.id);
              const back = yield* Effect.transposeOption(
                Option.map(
                  year.closingJournalId,
                  Effect.fnUntraced(function* (journalId) {
                    const { description, lines, source } = yield* repository.get(journalId);
                    return yield* insertPosted(company, {
                      date: endsOn,
                      description,
                      lines: Rules.opposite(lines),
                      source,
                      key: Option.some(`${closingKeys.reopens}${endsOn}/${journalId}`),
                      reversesId: Option.some(journalId),
                    });
                  }),
                ),
              );

              return {
                to: next,
                event: happened(PeriodEvent.YearReopened, {
                  companyId: company.id,
                  from: year.from,
                  to: year.to,
                  journalId: Option.map(back, ({ id }) => id),
                }),
              };
            }),
            revision,
          ),
      };
    },
  );
