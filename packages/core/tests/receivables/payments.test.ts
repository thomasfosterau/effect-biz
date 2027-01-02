/** Unit: what is decided of payments. */
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import * as Currency from "../../src/Currency.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import type * as Money from "../../src/Money.ts";
import * as CustomerPayment from "../../src/receivables/CustomerPayment.ts";
import * as PaymentRules from "../../src/receivables/internal/payments.ts";
import { AUD, day, money, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { refusalOf } from "./fixtures.ts";

const USD = Currency.make("USD");
const today = day("2026-07-20");

/** A payment or a refund that the bank made something of in Australian dollars. */
const paying = Effect.fnUntraced(function* (
  kind: CustomerPayment.Kind,
  amount: Money.Money,
  base: Money.Money,
) {
  const worth = yield* Effect.fromResult(PaymentRules.converted(amount, base, AUD, today));

  return PaymentRules.recorded({
    ...fieldsOf(yield* sampleOf(CustomerPayment.CustomerPayment)),
    ...worth,
    kind,
    amount,
    date: today,
  });
});

describe("a payment", () => {
  it.effect("is worth what the bank made of it, at the rate that makes it so", () =>
    Effect.gen(function* () {
      const { next } = yield* paying("payment", money("33.33", USD), money("51.11"));
      const again = yield* Effect.fromResult(
        PaymentRules.convertedAt(money("33.33", USD), next.rate),
      );
      expect([show(again.base), next.rate.source]).toEqual(["51.11 AUD", "CustomerPayment"]);
      const refused = (amount: Money.Money, base: Money.Money) =>
        refusalOf(paying("payment", amount, base));
      expect([
        yield* refused(money("5", USD), money("5", USD)),
        yield* refused(money("5"), money("6")),
        yield* refused(money("5", USD), money("6.001")),
      ]).toEqual(["receivables.other-currency", "receivables.other-base", "core.money-scale"]);
    }),
  );

  it.effect("is the same again only for the same amount, whichever way it went", () =>
    Effect.gen(function* () {
      const { next } = yield* paying("payment", money("5"), money("5"));
      const asked = (other: Partial<Parameters<typeof PaymentRules.sameAs>[1]>) =>
        refusalOf(Effect.fromResult(PaymentRules.sameAs(next, { ...fieldsOf(next), ...other })));
      expect([
        yield* asked({ amount: money("5.00") }),
        yield* asked({ amount: money("5", USD) }),
        yield* asked({ kind: "refund" }),
      ]).toEqual(["Accepted", "receivables.external-key-taken", "receivables.external-key-taken"]);
    }),
  );
});
