/**
 * Payments and refunds that were made through `Payments`, recorded as the
 * customer's. Call it with what the provider's webhook tells of, or a list
 * of what there is: each is recorded once, however often it is heard of.
 *
 * See {@link record} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PaymentsMoney from "../payments/Money.js";
import type * as PaymentIntent from "../payments/PaymentIntent.js";
import type * as Refund from "../payments/Refund.js";
import * as CustomerPayment from "./CustomerPayment.js";
import * as CustomerPayments from "./CustomerPayments.js";

/** What the provider does not say of a payment: whose it is, and how to read and record it. */
export interface Options extends Omit<CustomerPayment.RecordInput, "amount" | "externalKey"> {
  /** What the provider is called in `externalKey`, such as `stripe`. Never change it: what was recorded would be recorded again. */
  readonly provider: string;
  /** The provider's minor units: `StripePayments.minorUnits` for Stripe. */
  readonly minorUnits: PaymentsMoney.MinorUnits;
}

/** What was made through a provider, as `record` and `refund` take it. */
const inputOf = Effect.fnUntraced(function* (
  made: { readonly id: string; readonly amount: number; readonly currency: string },
  { provider, minorUnits, ...input }: Options,
) {
  const amount = yield* Effect.fromResult(PaymentsMoney.toMoney(made, minorUnits));

  return { ...input, amount, externalKey: `${provider}/${made.id}` };
});

type Recorded = Effect.Effect<
  Option.Option<CustomerPayment.CustomerPayment>,
  Effect.Error<ReturnType<CustomerPayments.Service["record"]>>,
  | CustomerPayments.CustomerPayments
  | Effect.Services<ReturnType<CustomerPayments.Service["record"]>>
>;

/**
 * Records a payment that succeeded, by `CustomerPayments.record`. One that
 * has not succeeded, or not yet, records nothing and gives `None`.
 *
 * It records the payment's whole `amount`, so give what was captured where
 * that is less. It counts from today unless given a `date`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import type * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import { PaymentIntent } from "@thomasfosterau/effect-biz/Payments";
 * import * as OnlinePayments from "@thomasfosterau/effect-biz/receivables/OnlinePayments";
 *
 * // What a webhook tells of: ask the provider for the payment itself, and record it.
 * export const onPayment = Effect.fnUntraced(function* (id: string, customerId: Party.PartyId) {
 *   const intent = yield* PaymentIntent.retrieve(id);
 *   return yield* OnlinePayments.record(intent, {
 *     provider: "stripe",
 *     minorUnits: Currency.minorUnits, // `StripePayments.minorUnits` for Stripe
 *     customerId,
 *     method: "card",
 *     allocatedTo: "earliest-due",
 *   });
 * });
 *
 * console.log(typeof onPayment); // "function"
 * ```
 */
export const record: (intent: PaymentIntent.PaymentIntent, options: Options) => Recorded =
  Effect.fn("OnlinePayments.record")(function* (intent, options) {
    if (intent.status !== "succeeded") return Option.none();
    const input = yield* inputOf(intent, options);

    return Option.some(
      yield* CustomerPayments.CustomerPayments.use((payments) => payments.record(input)),
    );
  });

/**
 * Records a refund that succeeded, by `CustomerPayments.refund`. One that has
 * not succeeded, or not yet, records nothing and gives `None`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import type * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import { Refund } from "@thomasfosterau/effect-biz/Payments";
 * import * as OnlinePayments from "@thomasfosterau/effect-biz/receivables/OnlinePayments";
 *
 * export const onRefund = Effect.fnUntraced(function* (id: string, customerId: Party.PartyId) {
 *   const refund = yield* Refund.retrieve(id);
 *   return yield* OnlinePayments.refund(refund, {
 *     provider: "stripe",
 *     minorUnits: Currency.minorUnits,
 *     customerId,
 *     method: "card",
 *     allocatedTo: "earliest-due",
 *   });
 * });
 *
 * console.log(typeof onRefund); // "function"
 * ```
 */
export const refund: (refund: Refund.Refund, options: Options) => Recorded = Effect.fn(
  "OnlinePayments.refund",
)(function* (made, options) {
  if (made.status !== "succeeded") return Option.none();
  const input = yield* inputOf(made, options);

  return Option.some(
    yield* CustomerPayments.CustomerPayments.use((payments) => payments.refund(input)),
  );
});
