/** What `PaymentBatches` does, over its tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import * as Payable from "@thomasfosterau/effect-biz/payables/Payable";
import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import type * as PaymentBatches from "@thomasfosterau/effect-biz/payables/PaymentBatches";
import type * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import { Batches, Rules } from "@thomasfosterau/effect-biz/payables/ProviderInternal";
import {
  changer,
  documents,
  everyPage,
  expecting,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Payables from "./payables.js";
import { PayeeAccountStore, PaymentBatchStore } from "./stores.js";

/** What changes stored batches, for the service and the subscriber alike. */
export const changingBatches = Effect.map(
  Effect.all(
    {
      batches: PaymentBatchStore,
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ batches, recorder, companies, unitOfWork }) => {
    const store = documents(PaymentBatch.ENTITY, batches, recorder);
    return { batches, unitOfWork, store, change: changer(store, companies, unitOfWork) };
  },
);

const dependencies = Effect.all(
  {
    changing: changingBatches,
    accounts: PayeeAccountStore,
    approvals: approving,
    bankFiles: BankFiles.BankFiles,
    ids: Id.IdGenerator,
    numbers: NumberSequence.NumberSequences,
    owed: Payables.changing,
    rates: ExchangeRate.ExchangeRates,
  },
  { concurrency: 1 },
);

const inState = (
  batch: PaymentBatch.PaymentBatch,
  allowed: ReadonlyArray<PaymentBatch.Status>,
  command: string,
) => expecting(PaymentBatch.ENTITY, batch, allowed, command);

const serviceOf = ({
  changing: { batches, unitOfWork, store, change },
  accounts,
  approvals,
  bankFiles,
  ids,
  numbers,
  owed,
  rates,
}: Effect.Success<typeof dependencies>): PaymentBatches.Implementation => {
  const generate = <K extends string>(schema: Id.IdSchema<Id.BrandKey<K>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** The current company's payables with these ids. */
  const payablesOf = Effect.fnUntraced(function* (
    payableIds: Array.NonEmptyReadonlyArray<Payable.PayableId>,
  ) {
    const companyId = yield* Tenancy.currentCompany;
    const found = yield* owed.payables.getMany(payableIds);
    return yield* Effect.forEach(
      payableIds,
      (id) =>
        Effect.fromOption(
          Array.findFirst(found, (each) => each.id === id && each.companyId === companyId),
          () => new BizError.NotFound({ entity: Payable.ENTITY, id }),
        ),
      { concurrency: 1 },
    );
  });

  /** What a batch of these payables pays. */
  const paidOf = Effect.fnUntraced(function* (
    batchId: Payable.PaymentBatchId,
    inputs: PaymentBatch.CreateInput["payables"],
    chosen: ReadonlyArray<PayeeAccount.PayeeAccountId>,
  ) {
    const payables = yield* payablesOf(Array.map(inputs, ({ payableId }) => payableId));
    const { companyId, currency } = Array.headNonEmpty(payables);
    const verified = yield* everyPage((page) =>
      accounts.find(
        {
          eq: { companyId, currency, status: "verified" },
          in: { payeeId: Array.dedupe(Array.map(payables, ({ payeeId }) => payeeId)) },
        },
        page,
      ),
    ).pipe(Effect.catchTag("ValidationError", Effect.die));
    const paymentIds = yield* Effect.forEach(payables, () => generate(Payable.PaymentId), {
      concurrency: 1,
    });
    const picked = Array.zipWith(payables, inputs, (payable, { amount }) => ({
      payable,
      amount: Option.fromUndefinedOr(amount),
    }));
    return yield* Effect.fromResult(
      Batches.paymentsOf(batchId, picked, verified, chosen, paymentIds),
    );
  });

  /** Decides something of every payable of some payments, each on its own. */
  const eachPayable = (
    payments: ReadonlyArray<PaymentBatch.Payment>,
    decide: (
      payable: Payable.Payable,
      item: PaymentBatch.Item,
      payment: PaymentBatch.Payment,
    ) => Rules.Moved,
  ) =>
    Effect.forEach(
      payments,
      (payment) =>
        Effect.forEach(
          payment.items,
          (item) =>
            Effect.flatMap(owed.payables.get(item.payableId), (payable) =>
              owed.move(payable, decide(payable, item, payment)),
            ),
          { concurrency: 1, discard: true },
        ),
      { concurrency: 1, discard: true },
    );

  const give = (batch: PaymentBatch.PaymentBatch, payments = batch.payments) =>
    eachPayable(payments, (payable) => Rules.given(payable, batch.id));

  const take = (batch: PaymentBatch.PaymentBatch) =>
    eachPayable(batch.payments, (payable, { amount }) =>
      Rules.taken(payable, { batchId: batch.id, amount }),
    );

  /** The payables of a batch, as they are stored now. */
  const paidBy = (batch: PaymentBatch.PaymentBatch) =>
    owed.payables.getMany(Array.map(Batches.itemsOf(batch), ({ payableId }) => payableId));

  /** Refuses a batch that would pay something that it should not by now. */
  const check = Effect.fnUntraced(function* (batch: PaymentBatch.PaymentBatch) {
    const payables = yield* paidBy(batch);
    const into = yield* accounts.getMany(Array.map(batch.payments, ({ accountId }) => accountId));
    yield* Effect.fromResult(Batches.checked(batch, { payables, accounts: into }));
  });

  return {
    create: Effect.fnUntraced(function* ({ payables, accounts: chosen = [], payOn }) {
      const id = yield* generate(Payable.PaymentBatchId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const batch = yield* store.insert(
            Batches.created({
              ...(yield* paidOf(id, payables, chosen)),
              id,
              companyId,
              number: yield* numbers.next(companyId, PaymentBatch.documentType),
              payOn,
              audit: yield* Audit.created,
            }),
          );
          yield* take(batch);

          return batch;
        }),
      );
    }),
    get: batches.get,
    find: batches.find,
    update: (id, { payables, accounts: chosen, payOn }, version) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "update");
          const paid =
            payables === undefined && chosen === undefined
              ? {}
              : yield* paidOf(
                  id,
                  payables ?? Batches.itemsOf(current),
                  chosen ?? Array.map(current.payments, ({ accountId }) => accountId),
                );
          const decided = Batches.updated(current, {
            ...paid,
            ...(payOn !== undefined && { payOn }),
          });
          const kept = Array.map(Batches.itemsOf(decided.next), ({ payableId }) => payableId);
          yield* eachPayable(current.payments, (payable) =>
            Array.contains(kept, payable.id) ? Rules.unchanged(payable) : Rules.given(payable, id),
          );
          yield* take(decided.next);

          return decided;
        }),
      ),
    submit: (id, comment, version) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "submit");
          yield* check(current);
          const submission = yield* approvals.ask(
            PaymentBatch.ENTITY,
            id,
            { amount: current.total },
            comment,
          );
          const stamp = yield* Audit.stamp;

          return Option.match(submission, {
            onNone: () => Batches.approved(current, stamp),
            onSome: (waiting) => Batches.submitted(current, waiting),
          });
        }),
      ),
    revise: (id, version) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["submitted", "approved"], "revise");
          yield* approvals.withdraw(current.submission);

          return Batches.updated(current, { submission: Option.none(), approved: Option.none() });
        }),
      ),
    cancel: (id, version) =>
      change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "submitted", "approved"], "cancel");
          yield* approvals.withdraw(current.submission);
          yield* give(current);

          return Batches.dropped(current, yield* Audit.stamp);
        }),
      ),
    export: (id, version) =>
      UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["approved", "exported"], "export");
          yield* check(current);
          const payees = yield* Effect.forEach(
            current.payments,
            ({ accountId }) => accounts.detailsOf(accountId),
            { concurrency: 1 },
          );
          const file = yield* bankFiles.write(
            Redacted.make(Batches.fileOf(current, Array.map(payees, Redacted.value))),
          );
          yield* store.save(current, Batches.exported(current, yield* Audit.stamp));

          return file;
        }),
      ),
    confirm: (id, input = {}, version) =>
      change(store.load(id, version), (current, { baseCurrency: to }) =>
        Effect.gen(function* () {
          yield* inState(current, ["exported"], "confirm");
          const { currency: from, payOn } = current;
          const { on = payOn } = input;
          const given = yield* Effect.fromResult(Batches.rateOf(current, input, to));
          const rate = yield* Option.match(given, {
            onNone: () => rates.rate({ from, to, on }),
            onSome: Effect.succeed,
          });
          const payables = yield* paidBy(current);
          const decided = yield* Effect.fromResult(
            Batches.completed(current, input, { payables, rate }, yield* Audit.stamp),
          );
          yield* eachPayable(decided.next.payments, (payable, { amount, base }, payment) =>
            Option.match(base, {
              onNone: () => Rules.given(payable, id),
              onSome: (share) =>
                Rules.settled(payable, {
                  batchId: id,
                  paymentId: payment.id,
                  amount,
                  base: share,
                  on,
                }),
            }),
          );

          return decided;
        }),
      ),
    returnPayment: (id, input, version) =>
      change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["completed"], "return");
          const on = input.on ?? (yield* todayAt(company));
          const { payment, decision } = yield* Effect.fromResult(
            Batches.returned(current, input, on),
          );
          yield* eachPayable([payment], (payable, { amount, base }) =>
            Option.match(base, {
              onNone: () => Rules.unchanged(payable),
              onSome: (share) =>
                Rules.reopened(payable, { paymentId: payment.id, amount, base: share }, on),
            }),
          );

          return decision;
        }),
      ),
  };
};

/** What `PaymentBatches` calls. */
export const paymentBatches = Effect.map(dependencies, serviceOf);
