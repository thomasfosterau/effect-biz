/** Unit: what a pay setup may hold, and what of it is in a period. */
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { AUD, day, money, percent } from "../catalogue/fixtures.ts";

const item = PayItem.PayItemId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
const accountOf = (last: string) =>
  PayeeAccount.PayeeAccountId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);
const one = accountOf("1");
const two = accountOf("2");
const three = accountOf("3");

const lasting = (from: string, to?: string): PaySetup.Recurring => ({
  payItemId: item,
  from: day(from),
  to: Option.map(Option.fromUndefinedOr(to), day),
  amount: Option.none(),
});

const isSetting = (input: PaySetup.SetInput) => Schema.is(PaySetup.SetInput)(input);

const isSplit = (shares: ReadonlyArray<PaySetup.Share>) =>
  isSetting({ split: Option.some({ shares, restTo: one }) });

const share = (accountId: PayeeAccount.PayeeAccountId, rate: string): PaySetup.Share => ({
  accountId,
  part: { _tag: "Percentage", percentage: percent(rate) },
});

describe("PaySetup", () => {
  it("has an item once on any one day", () => {
    const cases = [
      [lasting("2027-01-01", "2027-06-30"), lasting("2027-07-01")],
      [lasting("2027-01-01", "2027-06-30"), lasting("2027-06-30")],
      [lasting("2027-07-01"), lasting("2027-01-01")],
      [lasting("2027-07-01", "2027-06-30")],
    ];
    expect(Array.map(cases, (recurring) => isSetting({ recurring }))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("splits no more than all of a pay, into different accounts", () => {
    const amount = (value: string): PaySetup.Share => ({
      accountId: two,
      part: { _tag: "Amount", amount: money(value) },
    });
    expect([
      isSplit([share(two, "60"), share(three, "40")]),
      isSplit([amount("100"), share(three, "100")]),
      isSplit([share(two, "60"), share(three, "40.01")]),
      isSplit([share(one, "10")]),
      isSplit([share(two, "0")]),
      isSplit([amount("0")]),
    ]).toEqual([true, true, false, false, false, false]);
  });

  it("puts an employee's own amount where the item takes one", () => {
    const outcome = (calculation: PayItem.Calculation, amount?: string, currency = AUD) =>
      Result.match(
        PaySetup.calculationFor(
          { code: "ITEM", calculation },
          Option.map(Option.fromUndefinedOr(amount), (value) => money(value, currency)),
          AUD,
        ),
        { onFailure: ({ code }) => code, onSuccess: (own) => own },
      );
    const open: PayItem.Calculation = { _tag: "Amount", amount: Option.none() };
    const rate: PayItem.Calculation = { _tag: "HourlyRate", rate: Option.some(money("3")) };
    const formula: PayItem.Calculation = { _tag: "Formula", formula: "long-service" };
    expect(outcome(open, "5")).toEqual({ _tag: "Amount", amount: Option.some(money("5")) });
    expect(outcome(rate, "5")).toEqual({ _tag: "HourlyRate", rate: Option.some(money("5")) });
    expect(outcome(rate)).toEqual(rate);
    expect(outcome(formula)).toEqual(formula);
    expect(outcome(open)).toBe("payroll.amount-needed");
    expect(outcome(formula, "5")).toBe("payroll.amount-not-taken");
    expect(outcome(open, "5", Currency.make("NZD"))).toBe("payroll.currency-of-company");
  });

  it("has an item in the period on whose last day it lasts", () => {
    const period = { to: day("2027-01-31") };
    const isIn = (each: PaySetup.Recurring) =>
      PaySetup.recurringOn({ recurring: [each] }, period).length === 1;
    expect([
      isIn(lasting("2027-01-31")),
      isIn(lasting("2026-01-01", "2027-01-31")),
      isIn(lasting("2026-01-01", "2027-01-30")),
      isIn(lasting("2027-02-01")),
    ]).toEqual([true, true, false, false]);
  });
});
