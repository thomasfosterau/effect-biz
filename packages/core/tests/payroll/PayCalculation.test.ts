/** Unit: whole pays, worked out by hand, over a made-up country's rules. */
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as PayCalculation from "@thomasfosterau/effect-biz/payroll/PayCalculation";
import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import type * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import * as StandardPay from "@thomasfosterau/effect-biz/payroll/StandardPay";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { AUD, day, decimal, money, percent } from "../catalogue/fixtures.ts";
import { rules } from "./fixtures.ts";

const item = (
  last: string,
  code: string,
  kind: PayItem.Kind,
  calculation: PayItem.Calculation,
  category: Option.Option<string> = Option.none(),
): PaySetup.SettledItem => ({
  payItemId: PayItem.PayItemId.make(`0190a6e4-1c2d-7abc-8def-0000000000${last}`),
  code,
  kind,
  category,
  calculation,
});
const fixed = (value: string): PayItem.Calculation => ({
  _tag: "Amount",
  amount: Option.some(money(value)),
});
const times = (value: string): PayItem.Calculation => ({
  _tag: "OrdinaryRate",
  times: decimal(value),
});

const ordinary = item("a1", "ORD", "ordinary-earnings", times("1"));
const overtime = item("a2", "OT150", "overtime", times("1.5"));
const annualLeave = item("a3", "AL", "leave-payment", times("1"));
const leaveLoading = item("a4", "LOADING", "loading", {
  _tag: "Percentage",
  percentage: percent("17.5"),
  of: ["leave-payment"],
});
const tools = item("a5", "TOOLS", "allowance", fixed("15"), Option.some("tools"));
const mileage = item("a6", "MILEAGE", "reimbursement", fixed("40"));
const sacrifice = item("a7", "SACRIFICE", "salary-sacrifice", fixed("200"));
const union = item("a8", "UNION", "deduction", fixed("12.30"));
const dirt = item(
  "a9",
  "DIRT",
  "allowance",
  { _tag: "HourlyRate", rate: Option.some(money("1.10")) },
  Option.some("tools"),
);

const period = {
  number: 1,
  from: day("2027-01-04"),
  to: day("2027-01-17"),
  paidOn: day("2027-01-20"),
};

/** The terms of some days of the period. */
const during = (from: string, to: string, per: "year" | "hour", rate: string) => ({
  from: day(from),
  to: day(to),
  terms: {
    pay: { per, rate: money(rate), award: Option.none() },
    hours: { perWeek: decimal("38"), pattern: Option.none() },
  },
});
const salary = during("2027-01-04", "2027-01-17", "year", "78000");
const wages = [
  during("2027-01-04", "2027-01-10", "hour", "30"),
  during("2027-01-11", "2027-01-17", "hour", "32"),
];

const inputOf = (
  segments: ReadonlyArray<ReturnType<typeof during>>,
  more: Partial<PayCalculation.Input> = {},
  recurring: ReadonlyArray<PaySetup.SettledItem> = [],
): PayCalculation.Input => {
  const rounding = Money.halfEven(AUD);
  return {
    pay: {
      frequency: "fortnightly",
      period,
      standard: StandardPay.standardPayOf(segments, {
        frequency: "fortnightly",
        period,
        rounding,
      }),
      recurring,
    },
    salaryItem: ordinary,
    entries: [],
    leave: [],
    yearToDate: {
      taxable: money("1000"),
      withheld: money("200"),
      pensionable: money("900"),
      contributed: money("108"),
    },
    declaration: Option.none(),
    currency: AUD,
    rounding,
    ...more,
  };
};

const shown = ({ amount }: Money.Money) => BigDecimal.format(amount);

const payOf = (...input: Parameters<typeof inputOf>) =>
  PayCalculation.payOf(inputOf(...input), rules);

/** A pay as its lines and its totals, or what it is refused with. */
const slipOf = (...input: Parameters<typeof inputOf>) =>
  Result.match(payOf(...input), {
    onFailure: ({ code }) => code,
    onSuccess: ({ lines, gross, taxable, pensionable, withheld, contributed, net }) => ({
      lines: Array.map(
        lines,
        ({ code, hours, amount }) =>
          `${code} ${Option.match(hours, { onNone: () => "", onSome: (worked) => `${BigDecimal.format(worked)}h ` })}${shown(amount)}`,
      ),
      gross: shown(gross),
      taxable: shown(taxable),
      pensionable: shown(pensionable),
      withheld: Array.map(withheld, ({ amount }) => shown(amount)),
      contributed: Array.map(contributed, ({ amount }) => shown(amount)),
      net: shown(net),
    }),
  });

const linesOf = (...input: Parameters<typeof inputOf>) =>
  Result.match(payOf(...input), {
    onFailure: ({ code }): ReadonlyArray<string> => [code],
    onSuccess: ({ lines }) => Array.map(lines, ({ code, amount }) => `${code} ${shown(amount)}`),
  });

const full: Parameters<typeof inputOf> = [
  [salary],
  {
    entries: [
      { item: mileage, on: day("2027-01-06") },
      // 78,000 over 52 weeks of 38 hours is 39.4737 an hour: six times that.
      { item: overtime, on: day("2027-01-08"), hours: decimal("4") },
    ],
    leave: [{ on: day("2027-01-11"), hours: decimal("7.6"), item: Option.some(annualLeave) }],
  },
  [union, sacrifice, tools, leaveLoading],
];

describe("PayCalculation", () => {
  it("goes from a salary to what is paid, in the order of a pay slip", () => {
    expect(slipOf(...full)).toEqual({
      lines: [
        "ORD 68.4h 2700",
        "OT150 4h 236.84",
        "AL 7.6h 300",
        "LOADING 52.5",
        "TOOLS 15",
        "MILEAGE 40",
        "SACRIFICE 200",
        "UNION 12.3",
      ],
      gross: "3304.34",
      taxable: "3104.34",
      pensionable: "2700",
      withheld: ["620.87"],
      contributed: ["324"],
      net: "2511.17",
    });
  });

  it("adds the pay to the financial year", () => {
    const after = Result.map(payOf(...full), ({ yearToDate }) => [
      shown(yearToDate.taxable),
      shown(yearToDate.withheld),
      shown(yearToDate.pensionable),
      shown(yearToDate.contributed),
    ]);
    expect(after).toEqual(Result.succeed(["4104.34", "820.87", "3600", "432"]));
  });

  it("comes to the same, byte for byte, when it is worked out again", () => {
    const encoded = () =>
      Result.map(payOf(...full), (pay) =>
        Schema.encodeSync(Schema.fromJsonString(PayCalculation.PayCalculation))(pay),
      );
    const first = encoded();
    expect(Result.isSuccess(first)).toBe(true);
    expect(encoded()).toEqual(first);
  });

  it("pays hours at the rate of their day, and what goes by the hour for each ordinary one", () => {
    const worked = (on: string, of: PaySetup.SettledItem, count: string) => ({
      item: of,
      on: day(on),
      hours: decimal(count),
    });
    const entries = [
      worked("2027-01-05", ordinary, "38"),
      worked("2027-01-12", ordinary, "30.4"),
      worked("2027-01-12", overtime, "2"),
    ];
    const leave = [
      { on: day("2027-01-13"), hours: decimal("7.6"), item: Option.some(annualLeave) },
    ];
    expect(linesOf(wages, { entries, leave }, [dirt])).toEqual([
      "ORD 1140",
      "ORD 972.8",
      "OT150 96",
      "AL 243.2",
      "DIRT 41.8",
      "DIRT 33.44",
    ]);
  });

  it("takes leave out of a salary to the cent, whether it is paid or not", () => {
    const daily = (own: Option.Option<PaySetup.SettledItem>) =>
      Array.map(["04", "05", "06", "07", "08", "11", "12", "13", "14", "15"], (date) => ({
        on: day(`2027-01-${date}`),
        hours: decimal("7.6"),
        item: own,
      }));
    const odd = during("2027-01-04", "2027-01-17", "year", "70001");
    const away = payOf([odd], { leave: daily(Option.some(annualLeave)) });
    // A whole period of leave comes to the salary, and leaves no line of it.
    expect(Result.map(away, ({ gross }) => shown(gross))).toEqual(
      Result.map(payOf([odd]), ({ gross }) => shown(gross)),
    );
    expect(Result.map(away, ({ lines }) => lines.length)).toEqual(Result.succeed(10));
    expect(linesOf([odd], { leave: daily(Option.none()) })).toEqual([]);
    expect(linesOf([salary], { leave: Array.take(daily(Option.none()), 1) })).toEqual(["ORD 2700"]);
  });

  it("asks a formula with what came before it", () => {
    const tenth = item("b1", "TENTH", "bonus", { _tag: "Formula", formula: "tenth" });
    const formulas = HashMap.make([
      "tenth",
      ({ lines }: PayCalculation.FormulaInput) =>
        Result.map(
          Money.sum(
            AUD,
            Array.map(lines, ({ amount }) => amount),
          ),
          (sum) => Money.multiply(sum, decimal("0.1")),
        ),
    ] as const);
    expect(linesOf([salary], { formulas }, [tenth, tools])).toEqual([
      "ORD 3000",
      "TOOLS 15",
      "TENTH 301.5",
    ]);
    expect(linesOf([salary], {}, [tenth])).toEqual(["payroll.unknown-formula"]);
  });

  it("refuses what it can't work out, and to take off more than there is", () => {
    const on = day("2027-01-05");
    const off = (value: string, kind: PayItem.Kind) => item("b2", "OFF", kind, fixed(value));
    const refusals = [
      linesOf([salary], { entries: [{ item: overtime, on }] }),
      linesOf([wages[1] ?? salary], {
        entries: [{ item: overtime, on, hours: decimal("1") }],
      }),
      linesOf([salary], {
        entries: [
          { item: { ...tools, calculation: { _tag: "Amount", amount: Option.none() } }, on },
        ],
      }),
      linesOf([salary], {
        leave: [{ on, hours: decimal("76.1"), item: Option.none() }],
      }),
      linesOf([salary], {}, [{ ...tools, category: Option.none() }]),
      linesOf([salary], {}, [off("3000.01", "salary-sacrifice")]),
      linesOf([salary], {}, [off("2400.01", "deduction")]),
      linesOf([salary], {}, [off("2400", "deduction")]),
    ];
    expect(refusals).toEqual([
      ["payroll.hours-needed"],
      ["payroll.no-contract"],
      ["payroll.amount-needed"],
      ["payroll.too-much-leave"],
      ["payroll.untreated"],
      ["payroll.more-than-earned"],
      ["payroll.more-than-earned"],
      ["ORD 3000", "OFF 2400"],
    ]);
  });

  it("owes what an earlier pay should have been after a back-dated raise, and pays it late", () => {
    const before = payOf([salary]);
    const again = payOf([
      during("2027-01-04", "2027-01-10", "year", "78000"),
      during("2027-01-11", "2027-01-17", "year", "83200"),
    ]);
    const differences = (was: typeof before, is: typeof before) =>
      Result.gen(function* () {
        return yield* PayCalculation.backPayOf(yield* was, yield* is);
      });
    const raised = Result.getOrElse(differences(before, again), () => ({
      owed: [],
      overpaid: [],
    }));
    const earnedIn = { from: period.from, to: period.to };
    expect(raised).toEqual({
      owed: [{ item: { ...ordinary, calculation: fixed("100") }, earnedIn }],
      overpaid: [],
    });
    expect(differences(again, before)).toEqual(Result.succeed({ owed: [], overpaid: raised.owed }));
    const late = payOf([salary], {
      entries: Array.map(raised.owed, (each) => ({ ...each, on: day("2027-01-04") })),
    });
    expect(
      Result.map(late, ({ gross, lines }) => [
        shown(gross),
        Array.map(lines, (line) => Option.isSome(line.earnedIn)),
      ]),
    ).toEqual(Result.succeed(["3100", [false, true]]));
    // What was paid late is for other days, so it is not compared again.
    expect(differences(before, late)).toEqual(Result.succeed({ owed: [], overpaid: [] }));
  });
});
