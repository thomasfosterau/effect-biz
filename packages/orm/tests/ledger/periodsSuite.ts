import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as JournalEvent from "@thomasfosterau/effect-biz/ledger/JournalEvent";
import * as PeriodEvent from "@thomasfosterau/effect-biz/ledger/PeriodEvent";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import {
  amountOf,
  asKim,
  balancesAt,
  between,
  day,
  inCompany,
  money,
  newAccount,
  newChart,
  posted,
  refusalOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const today = day("2026-01-05");
const endsOn = day("2026-06-30");

/** A chart with somewhere for profit to go, and ten dollars of it. */
const profitable = Effect.fnUntraced(function* () {
  const periods = yield* Periods.Periods;
  const chart = yield* newChart();
  const kept = yield* newAccount("400", "equity");
  yield* periods.configure({ retainedEarningsId: kept.id });
  yield* posted(today, between(chart.bank, chart.sales, "10"));

  return { ...chart, kept };
});

const recorded = (key: string, lines: ReadonlyArray<Journal.LineInput>, date = today) =>
  JournalRecorder.JournalRecorder.use((recorder) =>
    recorder.record({ key, date, description: key, lines }),
  );

/** Runs one effect and some others at once, in real time. */
const together = <A, E, R, B, E2, R2>(
  one: Effect.Effect<A, E, R>,
  others: ReadonlyArray<Effect.Effect<B, E2, R2>>,
) =>
  TestClock.withLive(
    Effect.all(
      {
        one: Effect.exit(one),
        others: Effect.all(Array.map(others, Effect.exit), { concurrency: 4 }),
      },
      { concurrency: "unbounded" },
    ),
  );

export const periodsSuite = <E>(storage: Storage<E>): void =>
  suite("Periods", storage, (test) => {
    test("each company closes its own, from the revision it was read at", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        const { bank, sales } = yield* newChart();
        const fresh = yield* periods.books;
        const to = day("2026-01-31");
        // Posting changes nothing of the books, so it makes nobody's revision old.
        yield* posted(today, between(bank, sales, "10"));
        const closed = yield* periods.close({ to }, Option.getOrUndefined(fresh.revision));
        expect(yield* periods.books).toEqual(closed);
        expect(yield* periods.close({ to })).toEqual(closed);
        yield* inCompany(
          Effect.gen(function* () {
            const theirs = yield* newChart();
            yield* asKim(posted(today, between(theirs.bank, theirs.sales, "10")));
          }),
        );
        expect(yield* refusalOf(asKim(posted(today, between(bank, sales, "10"))))).toBe(
          "ledger.period-closed",
        );
      }));

    test("says what happened, once for each change", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        const outbox = yield* Outbox.Outbox;
        yield* profitable();
        const [from, to] = [day("2026-01-01"), day("2026-01-31")];
        yield* periods.close({ to });
        yield* periods.close({ to });
        yield* periods.lock({ to });
        yield* periods.unlock({ from });
        yield* periods.reopen({ from });
        yield* periods.closeYear({ endsOn });
        yield* periods.reopenYear({ endsOn });
        const events = [
          JournalEvent.Posted,
          ...Array.map(PeriodEvent.auditTrail, ({ event }) => event),
        ];
        const undelivered = yield* outbox.undelivered([
          { name: "test", types: Array.map(events, ({ type }) => type) },
        ]);
        const ours = Array.map(undelivered, ({ envelope }) => envelope.type);
        expect(ours).toEqual([
          "ledger.books.configured",
          "ledger.journal.posted",
          "ledger.periods.closed",
          "ledger.periods.locked",
          "ledger.periods.unlocked",
          "ledger.periods.reopened",
          "ledger.journal.posted",
          "ledger.year.closed",
          "ledger.journal.posted",
          "ledger.year.reopened",
        ]);
      }));

    test("closing a year takes in what modules keep, and accounts that were archived since", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        const accounts = yield* Accounts.Accounts;
        const { bank, receivable, sales, rent } = yield* profitable();
        const fees = yield* newAccount("210", "income", { isControl: true });
        yield* recorded("fee", between(receivable, fees, "3"));
        yield* posted(today, between(rent, bank, "20"));
        yield* posted(day("2026-07-01"), between(sales, bank, "10"));
        yield* accounts.archive(sales.id);
        yield* periods.closeYear({ endsOn });
        expect(yield* balancesAt(endsOn)).toEqual(["100 -10", "110 3", "400 7"]);
        expect(yield* balancesAt(day("2026-07-01"))).toEqual([
          "100 -20",
          "110 3",
          "200 10",
          "400 7",
        ]);
      }));

    test("a year with no income or expense closes without a journal", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        const kept = yield* newAccount("400", "equity");
        yield* periods.configure({ retainedEarningsId: kept.id });
        const { closedYears } = yield* periods.closeYear({ endsOn });
        expect(closedYears).toEqual([
          { from: day("2025-07-01"), to: endsOn, closingJournalId: Option.none() },
        ]);
        expect((yield* periods.reopenYear({ endsOn })).closedYears).toEqual([]);
      }));

    test("a year does not close over journals in another base currency", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        yield* profitable();
        const company = yield* Company.get(yield* Tenancy.currentCompany);
        yield* Company.update(
          new Company.Company({
            ...Struct.omit(company, ["baseCurrency"]),
            baseCurrency: Currency.make("USD"),
          }),
        );
        expect(yield* refusalOf(periods.closeYear({ endsOn }))).toBe("ledger.other-currency");
        expect((yield* periods.books).closedTo).toEqual(Option.none());
      }));

    test("what is posted late is converted at the rate of its own day", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        const { bank, sales } = yield* newChart();
        yield* periods.close({ to: day("2026-01-31") });
        const { date, lines } = yield* recorded("late", [
          { accountId: bank.id, side: "debit", amount: money("10", Currency.make("USD")) },
          { accountId: sales.id, side: "credit", amount: money("15") },
        ]);
        expect(date).toBe("2026-02-01");
        expect(Array.map(lines, ({ amount }) => amountOf(amount))).toEqual(["15", "15"]);
        const original = yield* Effect.fromOption(
          Option.flatMap(Array.head(lines), (line) => line.original),
        );
        expect(original.rate.on <= today).toBe(true);
      }));

    test("a year that closes while others post to it leaves nothing behind", () =>
      Effect.gen(function* () {
        const periods = yield* Periods.Periods;
        const { bank, sales } = yield* profitable();
        const journals = yield* Journals.Journals;
        const drafts = yield* Effect.forEach(
          Array.range(1, 4),
          (each) =>
            journals.create({
              date: today,
              description: `Draft ${each}`,
              lines: between(bank, sales, "1"),
            }),
          { concurrency: 1 },
        );
        const { others } = yield* together(
          periods.closeYear({ endsOn }).pipe(
            // Each that posts first makes it run again, and it gives up after some.
            Effect.retry({ times: 5, while: ({ _tag }) => _tag === "ConcurrencyConflict" }),
          ),
          Array.map(drafts, ({ id }) => journals.post(id)),
        );
        const { closedYears } = yield* periods.books;
        expect(closedYears).toHaveLength(1);
        const total = 10 + Array.filter(others, Exit.isSuccess).length;
        expect(yield* balancesAt(endsOn)).toEqual([`100 ${total}`, `400 -${total}`]);
      }));
  });
