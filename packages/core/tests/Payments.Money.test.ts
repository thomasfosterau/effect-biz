import { describe, expect, it } from "vite-plus/test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Currency from "../src/Currency.ts";
import * as Decimal from "../src/Decimal.ts";
import * as Exact from "../src/Money.ts";
import * as Money from "../src/payments/Money.ts";
import { failed, succeeded } from "./arbitraries.ts";

describe("Money schema", () => {
  const decode = Schema.decodeUnknownSync(Money.Money);

  it("decodes an integer minor-unit amount", () => {
    expect(decode({ amount: 2000, currency: "usd" }).amount).toBe(2000);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 20.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects amount %s",
    (amount) => {
      expect(() => decode({ amount, currency: "usd" })).toThrow(/amount/);
    },
  );

  it.each(["USD", "usd ", "us dollars", ""])("rejects currency %j", (currency) => {
    expect(() => decode({ amount: 1, currency })).toThrow(/currency/);
  });
});

/** A provider that takes ISK with two digits and MGA with none, unlike ISO 4217. */
const provider = (currency: Currency.CurrencyCode) =>
  currency === "ISK" ? 2 : currency === "MGA" ? 0 : Currency.minorUnits(currency);
const exact = (amount: string, currency: string) =>
  Exact.make(Decimal.make(amount), Currency.make(currency));

describe("fromMoney and toMoney", () => {
  it.each([
    ["12.5", "AUD", 1250],
    ["-0.05", "AUD", -5],
    ["500", "JPY", 500],
    ["1.234", "KWD", 1234],
    ["5", "ISK", 500],
    ["5", "MGA", 5],
  ])("converts %s %s to %i provider minor units and back", (amount, currency, minor) => {
    const payment = succeeded(Money.fromMoney(exact(amount, currency), provider));
    expect([payment.amount, payment.currency]).toEqual([minor, currency.toLowerCase()]);
    const back = succeeded(Money.toMoney(payment, provider));
    expect(Exact.Equivalence(back, exact(amount, currency))).toBe(true);
  });

  it.each([
    ["finer than both tables", "12.345", "AUD"],
    ["finer than the currency, though the provider has room", "5.5", "ISK"],
    ["finer than the provider, though the currency has room", "5.5", "MGA"],
  ])("refuses an amount %s", (_name, amount, currency) => {
    const violation = failed(Money.fromMoney(exact(amount, currency), provider));
    expect(violation.code).toBe("core.money-scale");
    expect(violation.details).toEqual(Option.some({ amount, currency }));
  });

  it("refuses an amount beyond the safe-integer range, either way", () => {
    const largest = exact("90071992547409.91", "AUD");
    expect(succeeded(Money.fromMoney(largest, provider)).amount).toBe(Number.MAX_SAFE_INTEGER);
    const over = exact("90071992547409.92", "AUD");
    expect(failed(Money.fromMoney(over, provider)).code).toBe("core.money-range");
    const unsafe = { amount: Number.MAX_SAFE_INTEGER + 1, currency: "aud" };
    expect(failed(Money.toMoney(unsafe, provider)).code).toBe("core.money-range");
    expect(failed(Money.toMoney({ amount: 0.5, currency: "aud" }, provider)).code).toBe(
      "core.money-range",
    );
  });

  it("reads a provider's currency in either case and refuses one that is not a code", () => {
    expect(succeeded(Money.toMoney({ amount: 1, currency: "AUD" }, provider)).currency).toBe("AUD");
    expect(failed(Money.toMoney({ amount: 1, currency: "aud " }, provider)).code).toBe(
      "core.invalid-currency",
    );
  });
});
