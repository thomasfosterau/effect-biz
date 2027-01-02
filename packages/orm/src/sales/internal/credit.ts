/** Whether a customer may owe as much as an order would have them owe. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import { Amounts, Invoices, Orders } from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import { SalesStores } from "./stores.js";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";

const dependencies = Effect.all(
  {
    orders: SalesStores.from("orders"),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    exposure: Effect.service(CreditExposure.CreditExposure),
    rates: Effect.service(ExchangeRate.ExchangeRates),
  },
  { concurrency: 1 },
);

/**
 * Why an order may not go ahead on credit, if there is a reason: the customer
 * is on hold, or it takes what they owe, with their other open orders, over
 * their limit.
 */
export const creditCheck = Effect.map(dependencies, ({ orders, profiles, exposure, rates }) =>
  Effect.fnUntraced(function* (order: SalesOrder.SalesOrder, company: Company.Company) {
    const { companyId, customerId } = order;
    const { mode } = company.rounding;
    const profile = yield* profiles.customers.get(Profile.profileIdOf(companyId, customerId)).pipe(
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone),
    );
    if (Option.exists(profile, ({ onCreditHold }) => onCreditHold)) {
      return Option.some("The customer is on credit hold");
    }
    const limit = Option.flatMap(profile, ({ creditLimit }) => creditLimit);
    if (Option.isNone(limit)) return Option.none<string>();
    const currency = company.baseCurrency;
    const request = { from: limit.value.currency, to: currency, on: order.pricedOn };
    const rate = yield* Option.match(ExchangeRate.resolve([], request), {
      onNone: () => rates.rate(request),
      onSome: Effect.succeed,
    });
    const owed = yield* exposure.receivable({ companyId, customerId, currency });
    const others = yield* everyPage((page) =>
      orders.find({ eq: { companyId, customerId }, in: { status: Orders.active } }, page),
    ).pipe(Effect.catchTag("ValidationError", Effect.die));

    const open = Array.map(
      [order, ...Array.filter(others, ({ id }) => id !== order.id)],
      (each) => Invoices.uninvoicedOf(each, mode).amount,
    );
    const total = BigDecimal.sum(owed.amount, BigDecimal.sumAll(open));
    return BigDecimal.isGreaterThan(total, Amounts.inBase(limit.value, rate, mode).amount)
      ? Option.some("It takes the customer over their credit limit")
      : Option.none<string>();
  }),
);
