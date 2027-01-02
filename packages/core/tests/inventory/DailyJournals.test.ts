/** Unit: what a company chose of its journals, and what a day's journal comes to. */
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";
import * as DimensionSet from "../../src/DimensionSet.ts";
import * as DailyJournals from "../../src/inventory/DailyJournals.ts";
import * as LedgerLink from "../../src/inventory/LedgerLink.ts";
import { day, money } from "../catalogue/fixtures.ts";

const today = day("2026-06-30");

/** The changes that some choices leave, all made today. */
const chosen = (...choices: ReadonlyArray<readonly [DailyJournals.Each, string]>) =>
  Array.reduce(choices, Array.empty<DailyJournals.Change>(), (changes, [each, from]) =>
    Result.match(DailyJournals.choose(changes, { each, from: day(from) }, today), {
      onFailure: ({ code }) => expect.unreachable(code),
      onSuccess: (next) => [...next],
    }),
  );

describe("What there is a journal of", () => {
  it("is each posting until a change begins", () => {
    const changes = chosen(["day", "2026-07-10"], ["posting", "2026-08-01"]);
    const on = (date: string) => DailyJournals.eachOn(changes, day(date));
    expect([on("2026-07-09"), on("2026-07-10"), on("2026-07-31"), on("2026-08-01")]).toEqual([
      "posting",
      "day",
      "day",
      "posting",
    ]);
  });

  it("is what was chosen last, and a change that changes nothing is none", () => {
    expect(chosen(["day", "2026-07-10"], ["day", "2026-07-05"])).toEqual([
      { from: "2026-07-05", each: "day" },
    ]);
    expect(chosen(["day", "2026-07-10"], ["posting", "2026-07-05"])).toEqual([]);
  });

  it("does not change for a day that has begun", () => {
    const refused = DailyJournals.choose([], { each: "day", from: today }, today);
    expect(Result.isFailure(refused) && refused.failure.code).toBe("inventory.day-has-begun");
  });
});

describe("What a day's journal comes to", () => {
  it("has one part for each purpose, facts and side", () => {
    const part = (amount: string, productCategory: string) => ({
      purpose: LedgerLink.purposes.stock,
      facts: { productCategory },
      amount: money(amount),
    });
    const parts = DailyJournals.addParts(
      [part("4", "wine")],
      [part("-1", "wine"), part("2", "mugs"), part("3", "wine"), part("-5", "wine")],
    );
    expect(
      Array.map(parts, ({ facts, amount }) => [
        facts.productCategory,
        BigDecimal.format(amount.amount),
      ]),
    ).toEqual([
      ["wine", "7"],
      ["wine", "-6"],
      ["mugs", "2"],
    ]);
  });

  it("keeps apart what has other dimensions, and adds up what has the same", () => {
    const perth = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001");
    const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000002");
    const part = (amount: string, dimensions?: DimensionSet.DimensionSet) => ({
      purpose: LedgerLink.purposes.costOfGoodsSold,
      facts: {},
      amount: money(amount),
      ...(dimensions !== undefined && { dimensions }),
    });
    const parts = DailyJournals.addParts(
      [part("1"), part("2", { place: perth, project: tower })],
      [part("4", { project: tower, place: perth }), part("8", { project: tower }), part("16", {})],
    );
    expect(Array.map(parts, ({ amount }) => BigDecimal.format(amount.amount))).toEqual([
      "17",
      "6",
      "8",
    ]);
  });
});
