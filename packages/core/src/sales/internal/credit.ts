/** Whether a customer may owe as much as an order would have them owe. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Company from "../../Company.js";
import * as ExchangeRate from "../../ExchangeRate.js";
import * as Profile from "../../party/Profile.js";
import * as ProfileRepository from "../../party/ProfileRepository.js";
import * as CreditExposure from "../CreditExposure.js";
import type * as SalesOrder from "../SalesOrder.js";
import * as SalesOrderRepository from "../SalesOrderRepository.js";
import { inBase } from "./amounts.js";
import { uninvoicedOf } from "./invoicing.js";
import { active } from "./orders.js";
import { everyPage } from "../../internal/service.js";

const dependencies = Effect.all(
  {
    orders: Effect.service(SalesOrderRepository.SalesOrderRepository),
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
export const makeCheck = Effect.map(dependencies, ({ orders, profiles, exposure, rates }) =>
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
      orders.find({ eq: { companyId, customerId }, in: { status: active } }, page),
    ).pipe(Effect.catchTag("ValidationError", Effect.die));

    const open = Array.map(
      [order, ...Array.filter(others, ({ id }) => id !== order.id)],
      (each) => uninvoicedOf(each, mode).amount,
    );
    const total = BigDecimal.sum(owed.amount, BigDecimal.sumAll(open));
    return BigDecimal.isGreaterThan(total, inBase(limit.value, rate, mode).amount)
      ? Option.some("It takes the customer over their credit limit")
      : Option.none<string>();
  }),
);
