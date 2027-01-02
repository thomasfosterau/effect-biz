/** Unit: what a pay item may be worked out from, and what a country's rules make of it. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Country from "../../src/Country.ts";
import * as Currency from "../../src/Currency.ts";
import * as PayItem from "../../src/payroll/PayItem.ts";
import * as PayrollRules from "../../src/payroll/PayrollRules.ts";
import { AUD, money, percent } from "../catalogue/fixtures.ts";
import { EXAMPLIA, rules } from "./fixtures.ts";

const percentageOf = (...of: PayItem.EarningKind[]): PayItem.Calculation => ({
  _tag: "Percentage",
  percentage: percent("10"),
  of: Array.isReadonlyArrayNonEmpty(of) ? of : ["ordinary-earnings"],
});

describe("the calculation of a pay item", () => {
  const codeOf = (kind: PayItem.Kind, calculation: PayItem.Calculation) =>
    Result.match(PayItem.checkCalculation({ kind, calculation }, AUD), {
      onSuccess: () => "fine",
      onFailure: ({ code }) => code,
    });

  it("is a percentage only of what is worked out before it", () => {
    expect(codeOf("loading", percentageOf("ordinary-earnings", "leave-payment"))).toBe("fine");
    expect(codeOf("deduction", percentageOf(...PayItem.EarningKind.literals))).toBe("fine");
    expect(codeOf("loading", percentageOf("loading"))).toBe("payroll.percentage-of");
    expect(codeOf("loading", percentageOf("leave-payment", "bonus"))).toBe("payroll.percentage-of");
    expect(codeOf("ordinary-earnings", percentageOf("overtime"))).toBe("payroll.percentage-of");
  });

  it("is in the company's currency", () => {
    const own = (currency: string): PayItem.Calculation => ({
      _tag: "HourlyRate",
      rate: Option.some(money("5", Currency.make(currency))),
    });
    expect(codeOf("allowance", own("AUD"))).toBe("fine");
    expect(codeOf("allowance", own("NZD"))).toBe("payroll.currency-of-company");
  });
});

describe("the rules of a country", () => {
  it.effect("are the last that were given for it, and none are made up", () =>
    Effect.gen(function* () {
      const own = { ...rules, categories: [] };
      const port = yield* Effect.map(
        Layer.build(PayrollRules.layer([rules, own])),
        Context.get(PayrollRules.PayrollRules),
      );
      expect(yield* port.of(EXAMPLIA)).toBe(own);
      const missing = yield* Effect.flip(port.of(Country.CountryCode.make("FR")));
      expect(missing).toMatchObject({ code: "payroll.no-rules" });
    }),
  );
});
