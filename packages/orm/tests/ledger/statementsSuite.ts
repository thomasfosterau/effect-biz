import { expect } from "vite-plus/test";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as FinancialStatements from "@thomasfosterau/effect-biz/ledger/FinancialStatements";
import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import * as Period from "@thomasfosterau/effect-biz/ledger/Period";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { between as within } from "../../../../tests/properties.ts";
import { amountOf, between, day, inCompany, newAccount, newChart, posted } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const start = day("2025-07-01");
const endsOn = day("2026-06-30");

/** Every day of the year, and some before and after it. */
const days = Array.makeBy(365 + 10, (index) => CalendarDate.addDays(start, index - 5));

/** Something that is posted: which accounts, how many cents, and when. */
const Step = Arbitrary.all({
  debit: within(0, 5),
  credit: within(0, 5),
  cents: within(1, 1_000_000),
  day: within(0, days.length - 1),
});

/** The accounts of a company that has posted a generated year, and closes it to `kept`. */
const aYear = Effect.fnUntraced(function* () {
  const recorder = yield* JournalRecorder.JournalRecorder;
  const periods = yield* Periods.Periods;
  const { bank, receivable, sales, rent } = yield* newChart();
  const loan = yield* newAccount("250", "liability");
  const kept = yield* newAccount("400", "equity");
  yield* periods.configure({ retainedEarningsId: kept.id });
  const chart = [bank, receivable, sales, rent, loan, kept] as const;
  const steps = yield* Arbitrary.sampleEffect(Step, { count: 60, seed: 42 });
  yield* Effect.forEach(
    steps,
    (step, index) =>
      recorder.record({
        key: `step/${index}`,
        date: days[step.day] ?? start,
        description: "Step",
        lines: between(
          chart[step.debit] ?? bank,
          chart[step.credit] ?? bank,
          BigDecimal.format(BigDecimal.make(BigInt(step.cents), 2)),
        ),
      }),
    { concurrency: 1, discard: true },
  );

  return { sales, rent };
});

/** What the balance sheet comes to on every day: the net assets, and the equity. */
const everyDay = Effect.fnUntraced(function* () {
  const statements = yield* FinancialStatements.FinancialStatements;
  const sheets = yield* Effect.forEach(
    Array.chunksOf(days, 13),
    ([asAt, ...comparedWith]) => statements.balanceSheet({ asAt, comparedWith }),
    { concurrency: 1 },
  );

  return {
    days: Array.flatMap(sheets, (sheet) => sheet.days),
    netAssets: Array.flatMap(sheets, (sheet) => Array.map(sheet.netAssets, amountOf)),
    equity: Array.flatMap(sheets, (sheet) => Array.map(sheet.totalEquity, amountOf)),
  };
});

export const statementsSuite = <E>(storage: Storage<E>): void =>
  suite("Financial statements", storage, (test) => {
    test("the balance sheet balances on every day of a year, before and after it is closed", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        yield* aYear();
        const open = yield* everyDay();
        expect(open.days).toEqual(days);
        expect(open.equity).toEqual(open.netAssets);
        expect(Array.dedupe(open.netAssets).length).toBeGreaterThan(20);
        yield* periods.closeYear({ endsOn });
        expect(yield* everyDay()).toEqual(open);
        yield* periods.reopenYear({ endsOn });
        expect(yield* everyDay()).toEqual(open);
      }));

    test("each figure is what its account's activity comes to, closing journals aside", () =>
      Effect.gen(function* () {
        const balances = yield* Balances.Balances;
        const statements = yield* FinancialStatements.FinancialStatements;
        const periods = yield* Periods.Periods;
        const { sales, rent } = yield* aYear();
        // Closed, reopened and closed again: three journals that are not trade.
        yield* periods.closeYear({ endsOn });
        yield* periods.reopenYear({ endsOn });
        yield* periods.closeYear({ endsOn });
        const { income, expense } = yield* statements.profitAndLoss({ from: start, to: endsOn });
        const plus = (sum: BigDecimal.BigDecimal, { amount }: Money.Money) =>
          BigDecimal.sum(sum, amount);
        const traded = Effect.fnUntraced(function* (id: typeof sales.id) {
          const { entries } = yield* balances.activity(id, { from: start, to: endsOn, limit: 500 });
          const counted = Array.filter(
            entries,
            ({ source }) => !Option.exists(source, ({ entityKind }) => entityKind === Period.YEAR),
          );
          expect(entries.length - counted.length).toBe(3);

          const none = BigDecimal.fromBigInt(0n);
          return BigDecimal.subtract(
            Array.reduce(
              Array.map(counted, (each) => each.debit),
              none,
              plus,
            ),
            Array.reduce(
              Array.map(counted, (each) => each.credit),
              none,
              plus,
            ),
          );
        });
        expect(Array.map(income.totals, amountOf)).toEqual([
          BigDecimal.format(BigDecimal.negate(yield* traded(sales.id))),
        ]);
        expect(Array.map(expense.totals, amountOf)).toEqual([
          BigDecimal.format(yield* traded(rent.id)),
        ]);
      }));

    test("they add up to the cent past what a number holds, and are the company's own", () =>
      Effect.gen(function* () {
        const statements = yield* FinancialStatements.FinancialStatements;
        const { bank, sales } = yield* newChart();
        yield* Effect.forEach(
          Array.range(1, 11),
          () => posted(start, between(bank, sales, "9999999999999.99")),
          { concurrency: 1 },
        );
        const input = { from: start, to: start };
        const { profit } = yield* statements.profitAndLoss(input);
        expect(Array.map(profit, amountOf)).toEqual(["109999999999999.89"]);
        const theirs = yield* inCompany(statements.profitAndLoss(input));
        expect(Array.map(theirs.profit, amountOf)).toEqual(["0"]);
      }));
  });
