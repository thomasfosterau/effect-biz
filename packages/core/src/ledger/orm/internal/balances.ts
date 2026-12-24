/** What is in a company's ledger, added up from the postings. None of it is stored, so it is never out of step. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as CalendarDate from "../../../CalendarDate.js";
import * as Company from "../../../Company.js";
import { refuseIf, todayAt } from "../../../internal/service.js";
import * as Money from "../../../Money.js";
import * as Tenancy from "../../../Tenancy.js";
import * as Account from "../../Account.js";
import type * as Balance from "../../Balance.js";
import type * as Balances from "../../Balances.js";
import * as Rules from "../../Rules.js";
import * as AccountRepository from "../AccountRepository.js";
import * as JournalRepository from "../JournalRepository.js";
import { isOwn } from "./accounts.js";
import { loader } from "./rows.js";

const byCode: O.Order<Balance.Row> = O.mapInput(O.String, ({ code }) => code);

/** What `Balances` calls. */
export const balances: Effect.Effect<
  Balances.Implementation,
  never,
  | AccountRepository.AccountRepository
  | JournalRepository.JournalRepository
  | Company.CompanyRepository
> = Effect.map(
  Effect.all(
    {
      accounts: Effect.service(AccountRepository.AccountRepository),
      journals: Effect.service(JournalRepository.JournalRepository),
      companies: Effect.service(Company.CompanyRepository),
    },
    { concurrency: 1 },
  ),
  ({ accounts, journals, companies }) => {
    const load = loader(Account.ENTITY, accounts, isOwn);

    /** What was posted, all of it in the base currency the company has now. */
    const totalsIn = Effect.fnUntraced(function* (
      { id, baseCurrency }: Company.Company,
      query: Omit<JournalRepository.TotalsQuery, "companyId">,
    ) {
      const totals = yield* journals.totals({ ...query, companyId: id });
      yield* refuseIf(
        Arr.some(totals, ({ currency }) => currency !== baseCurrency),
        () =>
          Rules.violation(
            "other-currency",
            "There are journals in what was the base currency before",
            { currency: baseCurrency },
          ),
      );
      return totals;
    });

    return {
      trialBalance: Effect.fnUntraced(function* ({ asAt } = {}) {
        const companyId = yield* Tenancy.currentCompany;
        const company = yield* companies.get(companyId);
        const to = asAt ?? (yield* todayAt(company));
        const money = (minor: bigint) => Money.fromMinorUnits(minor, company.baseCurrency);
        const left = Arr.filter(
          yield* totalsIn(company, { to }),
          ({ debit, credit }) => debit !== credit,
        );
        const known = HashMap.fromIterable(
          Arr.map(
            yield* accounts.getMany(Arr.map(left, ({ accountId }) => accountId)),
            (each) => [each.id, each] as const,
          ),
        );
        const sides = Arr.map(left, (total) => ({
          accountId: total.accountId,
          ...Rules.net(total),
        }));
        const rows = yield* Effect.forEach(
          sides,
          ({ accountId, debit, credit }) =>
            Effect.map(
              // No account that was posted to is ever deleted.
              Effect.orDie(Effect.fromOption(HashMap.get(known, accountId))),
              ({ code, name, kind }) => ({
                accountId,
                code,
                name,
                kind,
                debit: money(debit),
                credit: money(credit),
              }),
            ),
          { concurrency: 1 },
        );
        const { debit, credit } = Arr.reduce(sides, Rules.nothing, Rules.plus);
        return {
          companyId,
          asAt: to,
          rows: Arr.sort(rows, byCode),
          debit: money(debit),
          credit: money(credit),
        };
      }),
      activity: Effect.fnUntraced(function* (accountId, { from, to, limit, cursor } = {}) {
        const companyId = yield* Tenancy.currentCompany;
        yield* load(companyId, accountId).pipe(Effect.catchTag("ConcurrencyConflict", Effect.die));
        const company = yield* companies.get(companyId);
        const until = { accountIds: [accountId], ...(to !== undefined && { to }) };
        const sumOf = (query: Omit<JournalRepository.TotalsQuery, "companyId">) =>
          Effect.map(totalsIn(company, query), Arr.reduce(Rules.nothing, Rules.plus));
        const before =
          from === undefined
            ? Rules.nothing
            : yield* sumOf({ accountIds: [accountId], to: CalendarDate.addDays(from, -1) });
        const within = yield* sumOf({ ...until, ...(from !== undefined && { from }) });
        const { items, nextCursor } = yield* journals.find(
          {
            eq: { companyId },
            range: {
              date: {
                ...(from !== undefined && { gte: from }),
                ...(to !== undefined && { lte: to }),
              },
            },
            accountIds: [accountId],
            sort: [{ field: "date", direction: "asc" }],
          },
          {
            ...(limit !== undefined && { limit }),
            ...(cursor !== undefined && { cursor }),
          },
        );
        return {
          accountId,
          opening: Rules.balanceOf(before, company.baseCurrency),
          closing: Rules.balanceOf(Rules.plus(before, within), company.baseCurrency),
          entries: Arr.map(items, (journal) => {
            const { debit, credit } = Option.getOrElse(
              HashMap.get(Rules.sumsOf(journal.lines), accountId),
              () => Rules.nothing,
            );
            return {
              journalId: journal.id,
              number: journal.number,
              date: journal.date,
              description: journal.description,
              source: journal.source,
              debit: Money.fromMinorUnits(debit, company.baseCurrency),
              credit: Money.fromMinorUnits(credit, company.baseCurrency),
            };
          }),
          nextCursor,
        };
      }),
    };
  },
);
