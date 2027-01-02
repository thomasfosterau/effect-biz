import { expect } from "vite-plus/test";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import type * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
import { between as within } from "../../../../tests/properties.ts";
import { balancesAt, between, day, inCompany, money, newChart, posted } from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const show = ({ amount }: Money.Money) => BigDecimal.format(amount);

/** Something somebody does: which accounts, how many cents, on which day, and whether it is taken back. */
const Step = Arbitrary.all({
  debit: within(0, 3),
  credit: within(0, 3),
  cents: within(1, 1_000_000),
  day: within(1, 28),
  isReversed: Arbitrary.schema(Schema.Boolean),
});

export const balancesSuite = <E>(storage: Storage<E>): void =>
  suite("Balances", storage, (test) => {
    test("the trial balance adds up to the cent past what a number holds", () =>
      Effect.gen(function* () {
        const { bank, sales } = yield* newChart();
        const largest = "9999999999999.99";
        // Ten thousand million million cents is more than 2^53.
        yield* Effect.forEach(
          Array.range(1, 11),
          () => posted(day("2026-01-05"), between(bank, sales, largest)),
          { concurrency: 1 },
        );
        expect(yield* balancesAt(day("2026-01-05"))).toEqual([
          "100 109999999999999.89",
          "200 -109999999999999.89",
        ]);
      }));

    test("its sides are equal after any postings and reversals, on every day", () =>
      Effect.gen(function* () {
        const recorder = yield* JournalRecorder.JournalRecorder;
        const { bank, receivable, sales, rent } = yield* newChart();
        const chart = [bank, receivable, sales, rent] as const;
        const steps = yield* Arbitrary.sampleEffect(Step, { count: 25, seed: 42 });
        const standing = Array.filter(steps, ({ isReversed }) => !isReversed);
        const expectedOf = (code: string, index: number) => {
          const cents = Array.reduce(standing, 0n, (sum, step) => {
            const debited = step.debit === index ? BigInt(step.cents) : 0n;
            return sum + debited - (step.credit === index ? BigInt(step.cents) : 0n);
          });
          return cents === 0n ? [] : [`${code} ${BigDecimal.format(BigDecimal.make(cents, 2))}`];
        };
        yield* Effect.forEach(
          steps,
          Effect.fnUntraced(function* (step, index) {
            const debit = chart[step.debit] ?? bank;
            const credit = chart[step.credit] ?? bank;
            const amount = BigDecimal.format(BigDecimal.make(BigInt(step.cents), 2));
            const date = day(`2026-01-${`${step.day}`.padStart(2, "0")}`);
            const key = `step/${index}`;
            yield* recorder.record({
              key,
              date,
              description: "Step",
              lines: between(debit, credit, amount),
            });
            if (step.isReversed) {
              yield* recorder.retract({
                key: `${key}/back`,
                retracts: key,
                date: day("2026-01-31"),
              });
            }
          }),
          { concurrency: 1 },
        );
        // `balancesAt` checks that the two sides are equal.
        yield* balancesAt(day("2026-01-10"));
        yield* balancesAt(day("2026-01-20"));
        expect(yield* balancesAt(day("2026-01-31"))).toEqual(
          Array.flatMap(chart, ({ code }, index) => expectedOf(code, index)),
        );
      }));

    test("an account's activity goes from one balance to the next", () =>
      Effect.gen(function* () {
        const balances = yield* Balances.Balances;
        const { bank, sales, rent } = yield* newChart();
        yield* posted(day("2026-01-31"), between(bank, sales, "100"));
        yield* posted(day("2026-02-20"), between(rent, bank, "30"));
        yield* posted(day("2026-02-01"), between(bank, sales, "5"));
        yield* posted(day("2026-03-01"), between(bank, sales, "7"));
        yield* posted(day("2026-02-10"), between(rent, sales, "9"));
        const february = { from: day("2026-02-01"), to: day("2026-02-28") };
        const all = yield* balances.activity(bank.id, february);
        expect([show(all.opening), show(all.closing)]).toEqual(["100", "75"]);
        const said = (entries: typeof all.entries) =>
          Array.map(entries, ({ date, debit, credit }) => `${date} ${show(debit)} ${show(credit)}`);
        expect(said(all.entries)).toEqual(["2026-02-01 5 0", "2026-02-20 0 30"]);
        const first = yield* balances.activity(bank.id, { ...february, limit: 1 });
        expect(said(first.entries)).toEqual(["2026-02-01 5 0"]);
        const next = yield* balances.activity(bank.id, {
          ...february,
          limit: 1,
          ...(Option.isSome(first.nextCursor) && { cursor: first.nextCursor.value }),
        });
        expect(said(next.entries)).toEqual(["2026-02-20 0 30"]);
        const ever = yield* balances.activity(bank.id);
        expect([show(ever.opening), show(ever.closing)]).toEqual(["0", "82"]);
      }));

    test("its dimensions add up to each account, for a journal of many lines", () =>
      Effect.gen(function* () {
        const balances = yield* Balances.Balances;
        const { bank, sales } = yield* newChart();
        const on = day("2026-01-05");
        const valueOf = (index: number) =>
          DimensionSet.ValueId.make(`0190a6e4-1c2d-7abc-8def-0000000000${index + 10}`);
        // More rows than one statement takes: each line has three dimensions, or none.
        const lines = Array.makeBy(60, (index): Journal.LineInput => ({
          accountId: sales.id,
          side: index % 7 === 0 ? "debit" : "credit",
          amount: money(`${index + 1}`),
          ...(index % 5 !== 0 && {
            dimensions: {
              project: valueOf(index % 3),
              region: valueOf(index % 2),
              "cost-centre": valueOf(index),
            },
          }),
        }));
        const signed = ({ side, amount }: Journal.LineInput) =>
          side === "debit" ? amount.amount : BigDecimal.negate(amount.amount);
        const total = BigDecimal.sumAll(Array.map(lines, signed));
        yield* posted(on, [
          ...lines,
          {
            accountId: bank.id,
            side: "debit",
            amount: money(BigDecimal.format(BigDecimal.negate(total))),
          },
        ]);
        const shownBy = (dimension: DimensionSet.Code) =>
          Effect.map(balances.byDimension({ dimension, to: on }), ({ rows }) =>
            Array.flatMap(rows, ({ accountId, valueId, debit, credit }) =>
              accountId === sales.id
                ? [
                    [
                      Option.getOrElse(valueId, () => "none"),
                      BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
                    ],
                  ]
                : [],
            ),
          );
        const expectedBy = (dimension: DimensionSet.Code) => {
          const nameOf = ({ dimensions = {} }: Journal.LineInput) =>
            dimensions[dimension] ?? "none";
          return Array.map(Array.sort(Array.dedupe(Array.map(lines, nameOf)), O.String), (name) => [
            name,
            BigDecimal.format(
              BigDecimal.sumAll(
                Array.map(
                  Array.filter(lines, (line) => nameOf(line) === name),
                  signed,
                ),
              ),
            ),
          ]);
        };
        yield* Effect.forEach(
          ["project", "region", "cost-centre"],
          (dimension) =>
            Effect.map(shownBy(dimension), (shown) => {
              expect(shown).toEqual(expectedBy(dimension));
            }),
          { concurrency: 1 },
        );
        expect(yield* shownBy("unheard-of")).toEqual([["none", BigDecimal.format(total)]]);
      }));

    test("a company's ledger is its own", () =>
      Effect.gen(function* () {
        const { bank, sales } = yield* newChart();
        yield* posted(day("2026-01-05"), between(bank, sales, "10"));
        expect(yield* inCompany(balancesAt(day("2026-01-05")))).toEqual([]);
        const byProject = Balances.Balances.use((balances) =>
          balances.byDimension({ dimension: "project", to: day("2026-01-05") }),
        );
        expect((yield* byProject).rows).toHaveLength(2);
        expect((yield* inCompany(byProject)).rows).toEqual([]);
      }));
  });
