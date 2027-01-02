/** What is in a company's ledger, added up from the postings. None of it is stored, so it is never out of step. */

import { refuseIf, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import type * as Balance from "@thomasfosterau/effect-biz/ledger/Balance";
import type * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import { isOwn } from "./accounts.js";
import { loader } from "./rows.js";
import type { Stores, TotalsQuery } from "./stores.js";

const byCode: O.Order<Balance.Row> = O.mapInput(O.String, ({ code }) => code);

/** Refuses to add up what was posted in a base currency that the company had before. */
export const checkCurrency = (
  baseCurrency: Currency.CurrencyCode,
  posted: ReadonlyArray<{ readonly currency: Currency.CurrencyCode }>,
) =>
  refuseIf(
    Array.some(posted, ({ currency }) => currency !== baseCurrency),
    () =>
      Rules.violation("other-currency", "There are journals in what was the base currency before", {
        currency: baseCurrency,
      }),
  );

/** What was posted, all of it in the base currency the company has now. */
export const totalsIn =
  (journals: Stores["journals"]) =>
  ({ id, baseCurrency }: Company.Company, query: Omit<TotalsQuery, "companyId">) =>
    Effect.tap(journals.totals({ ...query, companyId: id }), (totals) =>
      checkCurrency(baseCurrency, totals),
    );

/** What `Balances` calls. */
export const balances = ({
  accounts,
  journals,
}: Stores): Effect.Effect<Balances.Implementation, never, Company.CompanyRepository> =>
  Effect.map(Effect.service(Company.CompanyRepository), (companies) => {
    const load = loader(Account.ENTITY, accounts, isOwn);
    const totals = totalsIn(journals);

    return {
      trialBalance: Effect.fnUntraced(function* ({ asAt } = {}) {
        const companyId = yield* Tenancy.currentCompany;
        const company = yield* companies.get(companyId);
        const to = asAt ?? (yield* todayAt(company));
        const money = (minor: bigint) => Money.fromMinorUnits(minor, company.baseCurrency);
        const left = Array.filter(
          yield* totals(company, { to }),
          ({ debit, credit }) => debit !== credit,
        );
        const known = HashMap.fromIterable(
          Array.map(
            yield* accounts.getMany(Array.map(left, ({ accountId }) => accountId)),
            (each) => [each.id, each] as const,
          ),
        );
        const sides = Array.map(left, (total) => ({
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

        const { debit, credit } = Array.reduce(sides, Rules.nothing, Rules.plus);
        return {
          companyId,
          asAt: to,
          rows: Array.sort(rows, byCode),
          debit: money(debit),
          credit: money(credit),
        };
      }),
      activity: Effect.fnUntraced(function* (accountId, { from, to, limit, cursor } = {}) {
        const companyId = yield* Tenancy.currentCompany;
        yield* load(companyId, accountId).pipe(Effect.catchTag("ConcurrencyConflict", Effect.die));
        const company = yield* companies.get(companyId);
        const until = { accountId, ...(to !== undefined && { to }) };
        const sumOf = (query: Omit<TotalsQuery, "companyId">) =>
          Effect.map(totals(company, query), Array.reduce(Rules.nothing, Rules.plus));
        const before =
          from === undefined
            ? Rules.nothing
            : yield* sumOf({ accountId, to: CalendarDate.addDays(from, -1) });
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
          entries: Array.map(items, (journal) => {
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
  });
