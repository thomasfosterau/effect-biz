import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";
import * as Account from "../../src/ledger/Account.ts";
import * as Closing from "../../src/ledger/Closing.ts";
import * as Period from "../../src/ledger/Period.ts";
import * as Rules from "../../src/ledger/Rules.ts";
import { AUD } from "../catalogue/fixtures.ts";
import { day } from "./fixtures.ts";

const july = new Company.FiscalYearStart({ month: 7, day: 1 });
const january = new Company.FiscalYearStart({ month: 1, day: 1 });

const booksWith = (extent: Partial<Closing.Extent>) =>
  new Period.Books({
    ...Closing.untouched,
    ...extent,
    companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
    revision: Option.none(),
  });

const spans = ({ periods }: Period.Year) => Array.map(periods, ({ from, to }) => `${from} ${to}`);

const codeOf = <A>(result: Result.Result<A, { readonly code: string }>) =>
  Result.match(result, { onSuccess: () => "Accepted", onFailure: ({ code }) => code });

const [sales, rent, kept] = [
  Account.AccountId.make("sales"),
  Account.AccountId.make("rent"),
  Account.AccountId.make("kept"),
];

/** The year to June 2026, closed. */
const closed = booksWith({
  closedTo: Option.some(day("2026-06-30")),
  lockedTo: Option.some(day("2026-06-30")),
  closedYears: [
    { from: day("2025-07-01"), to: day("2026-06-30"), closingJournalId: Option.none() },
  ],
});

describe("the fiscal year that a day is in", () => {
  it("goes over the end of the calendar year, and changes on its first day", () => {
    const yearsOf = Array.map(["2026-06-30", "2026-07-01"], (on) => {
      const { from, to } = Closing.yearOn(july, Closing.untouched, day(on));
      return `${from} ${to}`;
    });
    expect(yearsOf).toEqual(["2025-07-01 2026-06-30", "2026-07-01 2027-06-30"]);
  });

  it("has periods that leave no day out when some months are shorter than others", () => {
    const start = new Company.FiscalYearStart({ month: 1, day: 31 });
    const year = Closing.yearOn(start, Closing.untouched, day("2026-03-01"));
    expect(Array.take(spans(year), 3)).toEqual([
      "2026-01-31 2026-02-27",
      "2026-02-28 2026-03-30",
      "2026-03-31 2026-04-29",
    ]);
    expect([year.periods.length, Array.last(spans(year))]).toEqual([
      12,
      Option.some("2026-12-31 2027-01-30"),
    ]);
  });

  it("is a short one after the company changes where its years start, and the closed ones stay", () => {
    const short = Closing.yearOn(january, closed, day("2026-08-15"));
    expect([short.from, short.to, short.periods.length]).toEqual(["2026-07-01", "2026-12-31", 6]);
    const before = Closing.yearOn(january, closed, day("2026-02-15"));
    expect([before.from, before.to, before.isClosed]).toEqual(["2025-07-01", "2026-06-30", true]);
    const earlier = Closing.yearOn(january, closed, day("2025-03-01"));
    expect([earlier.from, earlier.to]).toEqual(["2025-01-01", "2025-06-30"]);
    expect(codeOf(Closing.yearToClose(january, closed, day("2026-12-31")))).toBe("Accepted");
  });
});

describe("closing years", () => {
  it("leaves none out", () => {
    expect(codeOf(Closing.yearToClose(july, closed, day("2028-06-30")))).toBe(
      "ledger.earlier-year-open",
    );
  });

  it("does not reopen one under periods that were locked after it", () => {
    const { closedYears, closedTo } = closed;
    const later = booksWith({ closedYears, closedTo, lockedTo: Option.some(day("2026-07-31")) });
    expect(codeOf(Closing.reopenYear(later, day("2026-06-30")))).toBe("ledger.period-locked");
  });

  it("splits what is too much for a line, and balances", () => {
    const lines = Closing.closingLines(
      [
        { accountId: sales, debit: 0n, credit: 2n * Rules.mostMinor + 5n },
        { accountId: rent, debit: 7n, credit: 2n },
      ],
      kept,
      AUD,
    );
    expect(Array.map(lines, ({ accountId, side }) => `${side} ${accountId}`)).toEqual([
      "debit sales",
      "debit sales",
      "debit sales",
      "credit rent",
      "credit kept",
      "credit kept",
    ]);
    expect(codeOf(Rules.checkBalance(lines))).toBe("Accepted");
  });

  it("posts nothing to retained earnings when a year breaks even", () => {
    const lines = Closing.closingLines(
      [
        { accountId: sales, debit: 0n, credit: 5n },
        { accountId: rent, debit: 5n, credit: 0n },
      ],
      kept,
      AUD,
    );
    expect(Array.map(lines, ({ accountId }) => accountId)).toEqual([sales, rent]);
  });
});
