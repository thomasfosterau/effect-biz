/** What is decided of payments and refunds. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import * as ExchangeRate from "../../ExchangeRate.js";
import { fieldsOf } from "../../internal/copying.js";
import { type Decided, happened } from "../../internal/service.js";
import * as Money from "../../Money.js";
import * as Rate from "../../Rate.js";
import * as Rounding from "../../Rounding.js";
import type * as Receivable from "../Receivable.js";
import * as CustomerPayment from "../CustomerPayment.js";
import * as CustomerPaymentEvent from "../CustomerPaymentEvent.js";
import * as Books from "./books.js";

type Fields = ConstructorParameters<typeof CustomerPayment.CustomerPayment>[0];

const derived = (fields: Omit<Fields, "status">) =>
  new CustomerPayment.CustomerPayment({ ...fields, status: CustomerPayment.statusOf(fields) });

/** A payment or a refund as it is recorded. */
export const recorded = (
  fields: Omit<Fields, "status" | "voided" | "currency">,
): Decided<CustomerPayment.CustomerPayment> => {
  const next = derived({ ...fields, currency: fields.amount.currency, voided: Option.none() });
  return {
    next,
    events: [happened(CustomerPaymentEvent.Recorded, CustomerPaymentEvent.payloadOf(next))],
  };
};

/** What was asked of something that is recorded already, which has to be the same. */
export const sameAs = (
  stored: CustomerPayment.CustomerPayment,
  asked: Pick<CustomerPayment.CustomerPayment, "kind" | "amount" | "companyId" | "customerId">,
): Result.Result<CustomerPayment.CustomerPayment, BizError.BusinessRuleViolation> =>
  stored.kind === asked.kind &&
  stored.companyId === asked.companyId &&
  stored.customerId === asked.customerId &&
  Money.Equivalence(stored.amount, asked.amount)
    ? Result.succeed(stored)
    : Result.fail(
        Books.violation("external-key-taken", "Another payment has that external key", {
          customerPaymentId: stored.id,
        }),
      );

/** The scale of a rate that is worked out of two amounts: fine enough to make the one of the other again. */
const IMPLIED_SCALE = 12;

/** What the bank made of an amount in the base currency, and the rate that it implies. */
export const converted = (
  amount: Money.Money,
  base: Money.Money,
  to: Currency.CurrencyCode,
  on: CalendarDate.CalendarDate,
): Result.Result<Pick<Fields, "base" | "rate">, BizError.BusinessRuleViolation> =>
  Result.gen(function* () {
    if (base.currency !== to) {
      return yield* Result.fail(
        Books.violation("other-currency", `The company's base currency is ${to}`),
      );
    }
    if (amount.currency === to && !Money.Equivalence(amount, base)) {
      return yield* Result.fail(
        Books.violation("other-base", "It is in the base currency already"),
      );
    }
    yield* Money.toMinorUnits(base);
    const implied = Decimal.divide(
      base.amount,
      amount.amount,
      new Rounding.RoundingPolicy({ mode: "half-even", scale: IMPLIED_SCALE }),
    );
    const rate = yield* Rate.make(Option.getOrElse(implied, () => Decimal.zero));

    return {
      base,
      rate: new ExchangeRate.ExchangeRate({
        from: amount.currency,
        to,
        rate,
        on,
        source: CustomerPayment.ENTITY,
      }),
    };
  });

/** What an amount comes to at a rate to the base currency. */
export const convertedAt = (
  amount: Money.Money,
  rate: ExchangeRate.ExchangeRate,
): Result.Result<Pick<Fields, "base" | "rate">, BizError.BusinessRuleViolation> =>
  Result.map(ExchangeRate.convert(amount, rate, Money.halfEven(rate.to)), (base) => ({
    base,
    rate,
  }));

/** What a payment or a refund leaves with its customer. */
export const receivableFrom = (
  {
    id,
    companyId,
    customerId,
    kind,
    number,
    currency,
    amount,
    base,
    date,
    accountCategory,
    audit,
  }: CustomerPayment.CustomerPayment,
  receivableId: Receivable.ReceivableId,
): Parameters<typeof Books.record>[1] => ({
  id: receivableId,
  companyId,
  customerId,
  kind: kind === "payment" ? "credit" : "owed",
  entityKind: CustomerPayment.ENTITY,
  entityId: id,
  instalment: 1,
  number,
  accountCategory,
  currency,
  amount,
  base,
  date,
  dueOn: date,
  audit,
});

/** A payment or a refund as it is voided, on the day given or today: one of a later day than today, on its own. */
export const voided = (
  payment: CustomerPayment.CustomerPayment,
  stamp: Omit<Receivable.TakenBack, "on">,
  given: Option.Option<CalendarDate.CalendarDate>,
  today: CalendarDate.CalendarDate,
): Result.Result<
  Decided<CustomerPayment.CustomerPayment> & { readonly takenBack: Receivable.TakenBack },
  BizError.BusinessRuleViolation
> =>
  Result.map(
    Books.dayFrom(payment.date, given, today, () =>
      Books.violation("voided-early", "Nothing is voided before its own day"),
    ),
    (on) => {
      const takenBack = { ...stamp, on };
      const next = derived({ ...fieldsOf(payment), voided: Option.some(takenBack) });
      return {
        next,
        events: Array.of(
          happened(CustomerPaymentEvent.Voided, { ...CustomerPaymentEvent.payloadOf(next), on }),
        ),
        takenBack,
      };
    },
  );
