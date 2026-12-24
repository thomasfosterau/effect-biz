import { describe, expect, it } from "vite-plus/test";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as CalendarDate from "../src/CalendarDate.ts";
import * as Currency from "../src/Currency.ts";
import * as Decimal from "../src/Decimal.ts";
import * as ExchangeRate from "../src/ExchangeRate.ts";
import * as Rate from "../src/Rate.ts";

const rate = (from: string, to: string, value: string, on: string) =>
  new ExchangeRate.ExchangeRate({
    from: Currency.make(from),
    to: Currency.make(to),
    rate: new Rate.Rate({ value: Decimal.make(value) }),
    on: CalendarDate.CalendarDate.make(on),
    source: "test",
  });

const known = [
  rate("USD", "AUD", "1.6", "2026-06-10"),
  rate("USD", "AUD", "1.5", "2026-06-01"),
  rate("AUD", "USD", "0.5", "2026-06-20"),
  rate("AUD", "USD", "0.9", "2026-06-10"),
  rate("USD", "IDR", "10000000000000", "2026-06-01"),
];

describe("resolve", () => {
  it.each([
    ["USD", "AUD", "2026-05-31", "none"],
    ["USD", "AUD", "2026-06-09", "1.5 of 2026-06-01"],
    ["USD", "AUD", "2026-06-10", "1.6 of 2026-06-10"],
    ["USD", "AUD", "2026-07-01", "2 of 2026-06-20"],
    ["AUD", "USD", "2026-06-09", "0.666666666667 of 2026-06-01"],
    ["AUD", "USD", "2026-06-15", "0.9 of 2026-06-10"],
    ["IDR", "USD", "2026-06-15", "none"],
    ["IDR", "AUD", "2026-06-15", "none"],
    ["NZD", "NZD", "2026-06-15", "1 of 2026-06-15"],
  ])("%s to %s on %s: %s", (from, to, on, expected) => {
    const found = ExchangeRate.resolve(known, {
      from: Currency.make(from),
      to: Currency.make(to),
      on: CalendarDate.CalendarDate.make(on),
    });
    expect(
      Option.match(found, {
        onNone: () => "none",
        onSome: (each) => `${BigDecimal.format(each.rate.value)} of ${each.on}`,
      }),
    ).toBe(expected);
  });
});
