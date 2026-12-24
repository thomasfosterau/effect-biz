import { describe, expect, it } from "vite-plus/test";
import * as Result from "effect/Result";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { Money as PaymentsMoney } from "@thomasfosterau/effect-biz/Payments";
import * as StripePayments from "../src/StripePayments.ts";

describe("StripePayments.minorUnits", () => {
  // The rows where Stripe departs from ISO 4217 charge 100 times too little or
  // too much if the ISO table is used.
  it.each([
    ["AUD", 500],
    ["JPY", 5],
    ["KWD", 5000],
    ["ISK", 500],
    ["UGX", 500],
    ["MGA", 5],
  ])("charges 5 %s as %i", (code, amount) => {
    const money = Money.make(Decimal.make("5"), Currency.make(code));
    const payment = PaymentsMoney.fromMoney(money, StripePayments.minorUnits);
    expect(Result.getOrUndefined(payment)?.amount).toBe(amount);
  });
});
