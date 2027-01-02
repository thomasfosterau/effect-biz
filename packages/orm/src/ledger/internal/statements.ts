/** What the financial statements are made up of, added up from the postings. */

import { todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Closing from "@thomasfosterau/effect-biz/ledger/Closing";
import type * as FinancialStatements from "@thomasfosterau/effect-biz/ledger/FinancialStatements";
import * as Rules from "@thomasfosterau/effect-biz/ledger/Rules";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import { chartIn } from "./accounts.js";
import { checkCurrency } from "./balances.js";
import type { Stores } from "./stores.js";

/** What `FinancialStatements` calls. */
export const statements = ({
  accounts,
  books,
  journals,
}: Stores): Effect.Effect<FinancialStatements.Implementation, never, Company.CompanyRepository> =>
  Effect.map(Effect.service(Company.CompanyRepository), (companies) => {
    const current = Effect.flatMap(Tenancy.currentCompany, companies.get);
    const chartOf = chartIn(accounts);

    return {
      today: Effect.flatMap(current, todayAt),
      yearStart: Effect.fnUntraced(function* (on) {
        const { id, fiscalYearStart } = yield* current;
        const closed = yield* books.get(id);

        return Closing.yearOn(fiscalYearStart, closed, on).from;
      }),
      read: Effect.fnUntraced(function* (days) {
        const { id, baseCurrency } = yield* current;
        const parts = yield* journals.totalsBetween(id, days);
        yield* checkCurrency(baseCurrency, parts);
        // Read after what was posted, so that every account of that is there.
        const chart = yield* chartOf(id);

        /** What is in some of the parts of an account. */
        const sumOf = (some: typeof parts, closing: number) =>
          Array.reduce(
            Array.filter(some, (each) => each.closing === closing),
            Rules.nothing,
            Rules.plus,
          );
        return {
          currency: baseCurrency,
          accounts: chart,
          days: Array.map(days, (day, at) => {
            const byThen = Array.filter(parts, ({ index }) => index <= at);
            return {
              day,
              totals: Array.map(
                Record.values(Array.groupBy(byThen, ({ accountId }) => accountId)),
                (some) => ({
                  accountId: Array.headNonEmpty(some).accountId,
                  posted: sumOf(some, 0),
                  closing: sumOf(some, 1),
                }),
              ),
            };
          }),
        };
      }),
    };
  });
