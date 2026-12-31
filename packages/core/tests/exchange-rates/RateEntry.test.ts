/** Unit: which published rates are news, and where the next entry goes. */
import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as RateEntry from "../../src/exchange-rates/RateEntry.ts";
import * as Rate from "../../src/Rate.ts";
import { AUD, day, decimal } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";

const rate = (to: string, value: string, source = "RBA", on = "2026-06-30") =>
  new ExchangeRate.ExchangeRate({
    from: AUD,
    to: Currency.make(to),
    rate: new Rate.Rate({ value: decimal(value) }),
    on: day(on),
    source,
  });

/** Entries of some rates, each after those before it. */
const entered = (rates: ReadonlyArray<ExchangeRate.ExchangeRate>) =>
  Array.reduce(rates, Array.empty<RateEntry.RateEntry>(), (before, { from, to, on, ...each }) =>
    Array.append(
      before,
      new RateEntry.RateEntry({
        id: RateEntry.RateEntryId.make(
          `0190a6e4-1c2d-7abc-8def-00000000000${before.length.toString()}`,
        ),
        from,
        to,
        on,
        rate: each.rate,
        source: each.source,
        sequence: RateEntry.nextSequence(before, { from, to, on }),
        audit,
      }),
    ),
  );

const unsaid = (
  before: ReadonlyArray<ExchangeRate.ExchangeRate>,
  published: ReadonlyArray<ExchangeRate.ExchangeRate>,
) =>
  Array.map(
    RateEntry.unsaid(entered(before).toReversed(), published),
    ({ to, rate: { value } }) => `${to} ${BigDecimal.format(value)}`,
  );

describe("the published rates that are news", () => {
  it.each([
    ["none was entered", [], ["USD 0.65"]],
    ["it was entered, with other digits", [rate("USD", "0.650")], []],
    ["another source said the same", [rate("USD", "0.65", "manual")], ["USD 0.65"]],
    ["it was for another day", [rate("USD", "0.65", "RBA", "2026-06-29")], ["USD 0.65"]],
    ["it was corrected by hand since", [rate("USD", "0.65"), rate("USD", "0.7", "manual")], []],
    ["its source said otherwise", [rate("USD", "0.64")], ["USD 0.65"]],
    [
      "its source went back to what it said first",
      [rate("USD", "0.65"), rate("USD", "0.64")],
      ["USD 0.65"],
    ],
  ])("when %s", (_name, before, expected) => {
    expect(unsaid(before, [rate("USD", "0.65")])).toEqual(expected);
  });

  it("are numbered for each pair and day", () => {
    const sequences = Array.map(
      entered([
        rate("USD", "1"),
        rate("NZD", "1"),
        rate("USD", "2"),
        rate("USD", "3", "RBA", "2026-07-01"),
      ]),
      ({ sequence }) => sequence,
    );
    expect(sequences).toEqual([1, 1, 2, 1]);
  });
});
