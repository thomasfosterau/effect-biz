/** What `CustomerPayments` does, over its tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import { expecting, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import type * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import { Books, PaymentRules } from "@thomasfosterau/effect-biz/receivables/ProviderInternal";
import * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { partiesAs, profilesAs } from "../../party/internal/reading.js";
import { receivablesLookUp } from "./lookUp.js";
import { allocateInTurn, allocateParts } from "./inTurn.js";
import { writing } from "./writing.js";

const given = Option.fromUndefinedOr;

const dependencies = Effect.all(
  {
    writing,
    unitOfWork: UnitOfWork.UnitOfWork,
    ids: Id.IdGenerator,
    numbers: NumberSequence.NumberSequences,
    rates: ExchangeRate.ExchangeRates,
    parties: partiesAs(receivablesLookUp),
    profiles: profilesAs(receivablesLookUp),
  },
  { concurrency: 1 },
);

const serviceOf = ({
  writing: { receivables, companies, paymentStore, write, cancel },
  unitOfWork,
  ids,
  numbers,
  rates,
  parties,
  profiles,
}: Effect.Success<typeof dependencies>): CustomerPayments.Implementation => {
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** The books that a payment's own receivable is set against others in. */
  const booksFor = Effect.fnUntraced(function* (
    own: Parameters<typeof Books.record>[1],
    allocatedTo: CustomerPayment.AllocatedTo,
  ) {
    const { companyId, customerId, currency, kind, date } = own;
    if (Predicate.isString(allocatedTo)) {
      const open = yield* receivables.openOf({
        companyId,
        customerId,
        currency,
        kind: kind === "credit" ? "owed" : "credit",
      });
      return yield* allocateInTurn(Books.record(Books.open(open), own), own, date);
    }
    const named = yield* Effect.forEach(
      Array.dedupe(Array.map(allocatedTo, ({ receivableId }) => receivableId)),
      (id) => receivables.get(id),
      { concurrency: 1 },
    );
    return yield* allocateParts(Books.record(Books.open(named), own), own, allocatedTo, date);
  });

  const recording = (kind: CustomerPayment.Kind) =>
    Effect.fnUntraced(
      function* ({
        customerId: wanted,
        amount,
        base,
        date: day,
        method,
        reference,
        externalKey,
        allocatedTo = [],
      }: CustomerPayment.RecordInput) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* generate(CustomerPayment.CustomerPaymentId);
        const receivableId = yield* generate(Receivable.ReceivableId);
        return yield* UnitOfWork.within(
          unitOfWork,
          Effect.gen(function* () {
            const company = yield* companies.get(companyId);
            const { id: customerId } = yield* parties.get(wanted);
            const before = yield* Effect.transposeOption(
              Option.map(given(externalKey), (key) => receivables.paymentOfKey(companyId, key)),
            );
            const same = Option.flatten(before);
            if (Option.isSome(same)) {
              return yield* Effect.fromResult(
                PaymentRules.sameAs(same.value, { kind, amount, companyId, customerId }),
              );
            }
            const date = day ?? (yield* todayAt(company));
            const { baseCurrency: to } = company;
            yield* Effect.fromResult(Money.toMinorUnits(amount));
            const worth =
              base === undefined
                ? yield* Effect.flatMap(
                    rates.rate({ from: amount.currency, to, on: date }),
                    (rate) => Effect.fromResult(PaymentRules.convertedAt(amount, rate)),
                  )
                : yield* Effect.fromResult(PaymentRules.converted(amount, base, to, date));
            const profile = yield* profiles.customerOf(companyId, customerId);
            const decided = PaymentRules.recorded({
              ...worth,
              id,
              companyId,
              customerId,
              kind,
              number: yield* numbers.next(companyId, CustomerPayment.documentType),
              date,
              amount,
              method,
              accountCategory: Option.flatMap(profile, ({ accountCategory }) => accountCategory),
              reference: given(reference),
              externalKey: given(externalKey),
              audit: yield* Audit.created,
            });
            const books = yield* booksFor(
              PaymentRules.receivableFrom(decided.next, receivableId),
              allocatedTo,
            );
            const stored = yield* paymentStore.insert(decided);
            yield* write(books);

            return stored;
          }),
        );
      },
      Effect.provideService(Id.IdGenerator, ids),
    );

  return {
    record: recording("payment"),
    refund: recording("refund"),
    get: receivables.payments.get,
    find: receivables.payments.find,
    void: Effect.fnUntraced(function* (id, { on } = {}, version) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const payment = yield* paymentStore.load(id, version);
          yield* expecting(CustomerPayment.ENTITY, payment, ["recorded"], "void");
          const today = yield* todayAt(yield* companies.get(payment.companyId));
          const { takenBack, ...decided } = yield* Effect.fromResult(
            PaymentRules.voided(payment, yield* Audit.stamp, given(on), today),
          );
          const own = yield* receivables.ofDocument({
            entityKind: CustomerPayment.ENTITY,
            entityId: id,
          });

          return yield* Effect.andThen(
            cancel(own, takenBack),
            paymentStore.save(payment, decided),
          ).pipe(Tenancy.withCompany(payment.companyId));
        }),
      );
    }),
  };
};

/** What `CustomerPayments` calls. */
export const payments = Effect.map(dependencies, serviceOf);
