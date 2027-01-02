/** Unit: what is recorded of a payment that a provider made. */
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { describe, expect } from "vite-plus/test";
import * as Currency from "../../src/Currency.ts";
import * as PaymentIntent from "../../src/payments/PaymentIntent.ts";
import * as Refund from "../../src/payments/Refund.ts";
import * as CustomerPayment from "../../src/receivables/CustomerPayment.ts";
import * as CustomerPayments from "../../src/receivables/CustomerPayments.ts";
import * as OnlinePayments from "../../src/receivables/OnlinePayments.ts";
import * as Party from "../../src/party/Party.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { as, company, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { refusalOf } from "./fixtures.ts";

const options: OnlinePayments.Options = {
  provider: "acme",
  // A provider that takes yen in hundredths, unlike ISO.
  minorUnits: (currency) => (currency === "JPY" ? 2 : Currency.minorUnits(currency)),
  customerId: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
  method: CustomerPayment.Method.make("card"),
  allocatedTo: "earliest-due",
};

const intent = (status: PaymentIntent.PaymentStatus, amount = 1250, currency = "usd") =>
  new PaymentIntent.PaymentIntent({
    id: "pi_1",
    amount,
    currency,
    status,
    customerId: Option.none(),
    paymentMethodId: Option.none(),
    clientSecret: Option.none(),
    description: Option.none(),
    metadata: {},
    created: 0,
  });

const refund = (status: Refund.RefundStatus) =>
  new Refund.Refund({
    id: "re_1",
    amount: 250,
    currency: "usd",
    status,
    paymentIntentId: Option.none(),
    chargeId: Option.none(),
    reason: Option.none(),
    metadata: {},
    created: 0,
  });

/** What was asked of `CustomerPayments` while something ran. */
const asked = Effect.fnUntraced(function* <E>(
  call: Effect.Effect<unknown, E, Effect.Services<ReturnType<typeof OnlinePayments.record>>>,
) {
  const calls = yield* Ref.make<ReadonlyArray<string>>([]);
  const noting = (verb: string) =>
    Effect.fnUntraced(function* (input: CustomerPayment.RecordInput) {
      const { amount, externalKey, method } = input;
      const line = `${verb} ${show(amount)} ${externalKey} ${method}`;
      yield* Ref.update(calls, (before) => [...before, line]);

      return yield* sampleOf(CustomerPayment.CustomerPayment);
    });
  const payments = yield* Layer.build(
    Layer.mock(CustomerPayments.CustomerPayments)({
      record: noting("record"),
      refund: noting("refund"),
    }),
  );
  yield* call.pipe(Effect.provide(payments), Tenancy.withCompany(company), as("ana"));

  return yield* Ref.get(calls);
});

describe("a payment made online", () => {
  it.effect("is recorded in the provider's own units, once it succeeded", () =>
    Effect.gen(function* () {
      expect(
        yield* Effect.forEach(
          [
            OnlinePayments.record(intent("succeeded"), options),
            OnlinePayments.record(intent("succeeded", 500, "jpy"), options),
            OnlinePayments.record(intent("processing"), options),
            OnlinePayments.refund(refund("succeeded"), options),
            OnlinePayments.refund(refund("failed"), options),
          ],
          asked,
          { concurrency: 1 },
        ),
      ).toEqual([
        ["record 12.5 USD acme/pi_1 card"],
        ["record 5 JPY acme/pi_1 card"],
        [],
        ["refund 2.5 USD acme/re_1 card"],
        [],
      ]);
    }),
  );

  it.effect("is refused in something that is no currency", () =>
    Effect.gen(function* () {
      const strange = OnlinePayments.record(intent("succeeded", 1, "points"), options);
      expect(yield* refusalOf(asked(strange))).toBe("core.invalid-currency");
    }),
  );
});
