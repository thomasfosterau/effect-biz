/** Unit: when a document is due, and how its total is split. */
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Money from "../../src/Money.ts";
import * as PaymentTerm from "../../src/payment-terms/PaymentTerm.ts";
import { AUD, day, money, percent, show } from "../catalogue/fixtures.ts";

const days = (count: number): PaymentTerm.Due => ({ _tag: "Days", days: count });
const endOfMonth = (count: number): PaymentTerm.Due => ({ _tag: "EndOfMonth", days: count });
const dayOfMonth = (date: number, months: number): PaymentTerm.Due => ({
  _tag: "DayOfMonth",
  day: date,
  months,
});

type Terms = Pick<PaymentTerm.PaymentTerm, "instalments" | "earlyPayment">;

const scheduled = (terms: Terms, on: string, total: Money.Money) =>
  Effect.fromResult(
    PaymentTerm.schedule(terms, { on: day(on), total }, Money.halfEven(total.currency)),
  );

const paymentsOf = ({ instalments }: PaymentTerm.Schedule) =>
  Array.map(instalments, ({ dueOn, amount }) => `${dueOn} ${show(amount)}`);

describe("when something is due", () => {
  it.each([
    [days(0), "2026-06-10", "2026-06-10"],
    [days(30), "2026-01-31", "2026-03-02"],
    [days(30), "2028-01-31", "2028-03-01"],
    [endOfMonth(0), "2027-02-01", "2027-02-28"],
    [endOfMonth(0), "2028-02-29", "2028-02-29"],
    [endOfMonth(30), "2026-12-05", "2027-01-30"],
    [dayOfMonth(20, 1), "2026-06-30", "2026-07-20"],
    [dayOfMonth(20, 1), "2026-12-01", "2027-01-20"],
    // The month is shorter than the day asked for, in a leap year and not, and from a longer month.
    [dayOfMonth(31, 1), "2027-01-31", "2027-02-28"],
    [dayOfMonth(31, 1), "2028-01-31", "2028-02-29"],
    [dayOfMonth(31, 2), "2026-02-28", "2026-04-30"],
  ])("%j of %s is %s", (due, on, expected) => {
    expect(PaymentTerm.dueOn(due, day(on))).toBe(expected);
  });
});

describe("a schedule", () => {
  it.effect("splits a total unevenly, to the cent, the first due first", () =>
    Effect.gen(function* () {
      const terms: Terms = {
        instalments: [
          { parts: 2, due: endOfMonth(30) },
          { parts: 1, due: days(0) },
          { parts: 4, due: dayOfMonth(15, 1) },
        ],
        earlyPayment: Option.none(),
      };
      const schedule = yield* scheduled(terms, "2026-06-10", money("100"));
      expect(paymentsOf(schedule)).toEqual([
        "2026-06-10 14.29 AUD",
        "2026-07-15 57.14 AUD",
        "2026-07-30 28.57 AUD",
      ]);
      expect(schedule.dueOn).toBe("2026-07-30");
      expect(paymentsOf(yield* scheduled(terms, "2026-06-10", money("-0.01")))).toEqual([
        "2026-06-10 0 AUD",
        "2026-07-15 -0.01 AUD",
        "2026-07-30 0 AUD",
      ]);
    }),
  );

  it.effect("takes the discount off the whole, until its last day", () =>
    Effect.gen(function* () {
      const { earlyPayment } = yield* scheduled(
        {
          instalments: [{ parts: 1, due: days(30) }],
          earlyPayment: Option.some({ percentage: percent("2.5"), days: 10 }),
        },
        "2028-02-20",
        money("99.99", AUD),
      );
      expect(
        Option.map(earlyPayment, ({ until, discount }) => `${until} ${show(discount)}`),
      ).toEqual(Option.some("2028-03-01 2.5 AUD"));
    }),
  );
});
