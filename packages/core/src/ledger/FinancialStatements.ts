/**
 * The financial statements service: the profit and loss, the balance sheet and
 * the cash flow statement of the current company, made up from its ledger's
 * own totals.
 *
 * A provider adds up what was posted, and makes the service with {@link make},
 * which puts it in the order of the chart of accounts.
 *
 * See {@link FinancialStatements} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as CalendarDate from "../CalendarDate.js";
import type * as Currency from "../Currency.js";
import { authorizing, refuseIf, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import type * as Account from "./Account.js";
import * as Balances from "./Balances.js";
import * as FinancialStatement from "./FinancialStatement.js";
import type { LedgerContext } from "./internal/calling.js";
import * as Internal from "./internal/statements.js";
import * as Rules from "./Rules.js";

/** What a call of the service gives. */
type Called<A> = Effect.Effect<A, Balances.ReadError, LedgerContext>;

/**
 * The financial statements service's shape. Whoever may read the balances
 * (`ledger:read`) may read these.
 */
export interface Service {
  /**
   * What the company earned and spent over some days, beside what it did over
   * others. None of them ends before it begins (`ledger.period-backwards`).
   */
  readonly profitAndLoss: (
    input?: FinancialStatement.ProfitAndLossInput,
  ) => Called<FinancialStatement.ProfitAndLoss>;
  /** What the company has and owes at the end of a day, beside what it did on others. */
  readonly balanceSheet: (
    input?: FinancialStatement.BalanceSheetInput,
  ) => Called<FinancialStatement.BalanceSheet>;
  /**
   * Where the company's cash came from and went to over some days, beside what
   * it did over others. None of them ends before it begins
   * (`ledger.period-backwards`).
   */
  readonly cashFlow: (
    input?: FinancialStatement.CashFlowInput,
  ) => Called<FinancialStatement.CashFlowStatement>;
}

/**
 * The {@link FinancialStatements} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as FinancialStatements from "@thomasfosterau/effect-biz/ledger/FinancialStatements";
 *
 * const day = CalendarDate.CalendarDate.make;
 *
 * // This quarter beside the same one of the year before.
 * export const quarter = FinancialStatements.FinancialStatements.use((statements) =>
 *   statements.profitAndLoss({
 *     from: day("2026-07-01"),
 *     to: day("2026-09-30"),
 *     comparedWith: [{ from: day("2025-07-01"), to: day("2025-09-30") }],
 *   }),
 * );
 *
 * console.log(Effect.isEffect(quarter)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class FinancialStatements extends Context.Service<FinancialStatements, Service>()(
  "@effect-biz/ledger/FinancialStatements/FinancialStatements",
) {}

/** What the statements show of an account. */
export type ChartAccount = Pick<
  Account.Account,
  "id" | "code" | "name" | "kind" | "parentId" | "isGroup" | "cashFlow"
>;

/** What was posted to an account up to the end of a day. */
export interface Total {
  /** The account. */
  readonly accountId: Account.AccountId;
  /** What journals posted, but for those that close a year. */
  readonly posted: Rules.Sums;
  /** What the journals that close a year posted, and those that take one of them back. */
  readonly closing: Rules.Sums;
}

/** What a ledger has at the end of some days. */
export interface Reading {
  /** The company's base currency, which the totals are in. */
  readonly currency: Currency.CurrencyCode;
  /** Every account and group of the company's, archived ones too. */
  readonly accounts: ReadonlyArray<ChartAccount>;
  /** The totals at the end of each day, of every account that was posted to by then. */
  readonly days: ReadonlyArray<{
    readonly day: CalendarDate.CalendarDate;
    readonly totals: ReadonlyArray<Total>;
  }>;
}

/** What a provider writes of {@link FinancialStatements}. */
export type Implementation = Provider.Methods<{
  /** Today, where the company is. */
  readonly today: Called<CalendarDate.CalendarDate>;
  /** The first day of the fiscal year that a day is in, as `Periods.year` has it. */
  readonly yearStart: (on: CalendarDate.CalendarDate) => Called<CalendarDate.CalendarDate>;
  /**
   * What the ledger has at the end of each of some days, which are in order
   * and each given once. It is one reading: what is posted meanwhile is in
   * the totals of every day it counts for, or of none.
   */
  readonly read: (days: Array.NonEmptyReadonlyArray<CalendarDate.CalendarDate>) => Called<Reading>;
}>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = Effect.tap(Tenancy.currentCompany, (companyId) =>
      authorizing(authorizer, Balances.actions)("read", companyId),
    );

    /** The periods asked for, with a reading at the end of each and of the day before it. */
    const over = Effect.fnUntraced(function* (raw: FinancialStatement.ProfitAndLossInput) {
      const input = yield* validated(FinancialStatement.ProfitAndLossInput, raw);
      const companyId = yield* authorize;

      const to = input.to ?? (yield* provider.today);
      const from = input.from ?? (yield* provider.yearStart(to));
      const periods = Array.prepend(input.comparedWith ?? [], { from, to });
      yield* refuseIf(
        Array.some(periods, (each) => each.to < each.from),
        () => Rules.violation("period-backwards", "A period does not end before it begins"),
      );
      const reading = yield* provider.read(
        Internal.daysOf(
          Array.flatMap(periods, (each) => [Internal.before(each.from), each.to] as const),
        ),
      );

      return { companyId, periods, reading };
    });
    return {
      profitAndLoss: Effect.fn("FinancialStatements.profitAndLoss")(function* (raw = {}) {
        const { companyId, periods, reading } = yield* over(raw);

        return { companyId, ...Internal.profitAndLoss(reading, periods) };
      }),
      cashFlow: Effect.fn("FinancialStatements.cashFlow")(function* (raw = {}) {
        const { companyId, periods, reading } = yield* over(raw);

        return { companyId, ...Internal.cashFlow(reading, periods) };
      }),
      balanceSheet: Effect.fn("FinancialStatements.balanceSheet")(function* (raw = {}) {
        const input = yield* validated(FinancialStatement.BalanceSheetInput, raw);
        const companyId = yield* authorize;

        const asAt = input.asAt ?? (yield* provider.today);
        const columns = yield* Effect.forEach(
          Array.prepend(input.comparedWith ?? [], asAt),
          (day) => Effect.map(provider.yearStart(day), (start) => ({ day, start })),
          { concurrency: 1 },
        );
        const reading = yield* provider.read(
          Internal.daysOf(
            Array.flatMap(columns, ({ day, start }) => [Internal.before(start), day] as const),
          ),
        );

        return { companyId, ...Internal.balanceSheet(reading, columns) };
      }),
    };
  });
