/** Unit: what the ledger says of a payment, with stand-ins for what it pays and a ledger in memory. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as BizError from "../../src/BizError.ts";
import * as Currency from "../../src/Currency.ts";
import * as Dispatcher from "../../src/Dispatcher.ts";
import type * as DomainEvent from "../../src/DomainEvent.ts";
import type * as EntityRef from "../../src/EntityRef.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import { happened } from "../../src/internal/service.ts";
import * as AccountMapping from "../../src/ledger/AccountMapping.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as ExchangeAccounts from "../../src/ledger/ExchangeAccounts.ts";
import * as Outbox from "../../src/Outbox.ts";
import * as LedgerLink from "../../src/payables/LedgerLink.ts";
import * as Payable from "../../src/payables/Payable.ts";
import * as Payables from "../../src/payables/Payables.ts";
import * as PaymentBatch from "../../src/payables/PaymentBatch.ts";
import * as PaymentBatches from "../../src/payables/PaymentBatches.ts";
import * as PaymentBatchEvent from "../../src/payables/PaymentBatchEvent.ts";
import * as Rate from "../../src/Rate.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { AUD, day, decimal, money } from "../catalogue/fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";
import { sampleOf } from "../provider.fixtures.ts";

const USD = Currency.make("USD");
const billed = AccountMapping.Purpose.make("bills.payable");
const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-0000000000${last}`;
const bill = Payable.PayableId.make(idOf("01"));
/** What was paid of a bill that was voided, which is for that payable. */
const counter = Payable.PayableId.make(idOf("02"));
const wages = Payable.PayableId.make(idOf("03"));
const related = Payable.PayableId.make(idOf("04"));
const documents: Readonly<Record<string, EntityRef.EntityRef & Partial<Payable.Payable>>> = {
  [bill]: { entityKind: "Bill", entityId: idOf("f1") },
  [related]: {
    entityKind: "Bill",
    entityId: idOf("f4"),
    accountCategory: Option.some("related-party"),
  },
  [counter]: { entityKind: Payable.ENTITY, entityId: bill },
  [wages]: { entityKind: "Payslip", entityId: idOf("f3") },
};

/** What the stand-in answers with. */
const kept = Ref.makeUnsafe(Option.none<PaymentBatch.PaymentBatch>());

const services = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(PaymentBatches.PaymentBatches)({
        get: (id) =>
          Effect.flatMap(Ref.get(kept), (batch) =>
            Effect.fromOption(
              batch,
              () => new BizError.NotFound({ entity: PaymentBatch.ENTITY, id }),
            ),
          ),
      }),
      Layer.mock(Payables.Payables)({
        get: (id) =>
          Effect.flatMap(sampleOf(Payable.Payable), (sample) =>
            Effect.fromOption(
              Option.map(
                Record.get(documents, id),
                (document) => new Payable.Payable({ ...fieldsOf(sample), ...document, id }),
              ),
              () => new BizError.NotFound({ entity: Payable.ENTITY, id }),
            ),
          ),
      }),
      Authorization.layerPermissive,
    ),
  ),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

interface Paid {
  readonly payableId: Payable.PayableId;
  readonly kind?: Payable.Kind;
  readonly amount: string;
  readonly base: string;
}

/** A batch in US dollars of one payment that was made, for what it cost, and one that was rejected. */
const batchOf = Effect.fnUntraced(function* (
  cost: string,
  paid: Array.NonEmptyReadonlyArray<Paid>,
) {
  const sample = yield* sampleOf(PaymentBatch.PaymentBatch);
  const items = Array.map(paid, ({ payableId, kind = "owed", amount, base }) => ({
    payableId,
    kind,
    amount: money(amount, USD),
    base: Option.some(money(base)),
    reference: "INV-1",
  }));
  const payment: PaymentBatch.Payment = {
    ...Array.headNonEmpty(sample.payments),
    id: Payable.PaymentId.make(idOf("d1")),
    items,
    amount: money("80", USD),
    base: Option.some(money(cost)),
    outcome: "paid",
  };
  const rejected: PaymentBatch.Payment = {
    ...payment,
    id: Payable.PaymentId.make(idOf("d2")),
    items: Array.map(items, (item) => ({ ...item, base: Option.none() })),
    base: Option.none(),
    outcome: "rejected",
  };
  const batch = new PaymentBatch.PaymentBatch({
    ...fieldsOf(sample),
    companyId: yield* Tenancy.currentCompany,
    currency: USD,
    payments: [payment, rejected],
    rate: Option.some(
      new ExchangeRate.ExchangeRate({
        from: USD,
        to: AUD,
        rate: new Rate.Rate({ value: decimal("1.6") }),
        on: day("2026-07-20"),
        source: "manual",
      }),
    ),
    status: "completed",
  });
  yield* Ref.set(kept, Option.some(batch));

  return { batch, payment };
});

/** Records an event, hands it to the subscriber, and says what refused it, or what each account holds. */
const after = Effect.fnUntraced(function* <P>(
  event: DomainEvent.DomainEvent<string, P, unknown>,
  payload: P,
) {
  const aggregate = { kind: PaymentBatch.ENTITY, id: idOf("b1"), version: 1 };
  yield* UnitOfWork.transaction(EventRecorder.record(happened(event, payload)(aggregate)));
  const posting = yield* LedgerLink.postPayments({ Bill: billed });
  const dispatcher = yield* Dispatcher.make([posting], { maxAttempts: 1 });
  yield* dispatcher.drain;
  const dead = yield* Outbox.Outbox.use(({ deadLetters }) => deadLetters);
  const { rows } = yield* Balances.Balances.use((balances) =>
    balances.trialBalance({ asAt: day("2026-07-31") }),
  );

  return Array.isReadonlyArrayNonEmpty(dead)
    ? Array.map(dead, ({ error }) => error.message)
    : Record.fromEntries(
        Array.map(rows, ({ code, debit, credit }) => [
          code,
          BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
        ]),
      );
});

/** An account for everything that is posted, by the name of its purpose. */
const mapAccounts = Effect.fnUntraced(function* () {
  const rules = yield* Effect.forEach(
    [
      { purpose: billed, kinds: ["liability"] as const },
      ...LedgerLink.needs,
      ...ExchangeAccounts.needs,
    ],
    ({ purpose, kinds }) =>
      Effect.map(newAccount(purpose, kinds[0]), ({ id: accountId }) => ({ purpose, accountId })),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) =>
    mappings.set({ rules: Array.isReadonlyArrayNonEmpty(rules) ? rules : [] }),
  );
});

const completedOf = (batch: PaymentBatch.PaymentBatch) => ({
  ...PaymentBatchEvent.payloadOf(batch),
  on: day("2026-07-20"),
  paid: money("80", USD),
});

layer(services, { buildPerTest: true })("a payment in the ledger", (it) => {
  it.effect("takes off what was owed, less a credit, and loses what the rate made of it", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { batch, payment } = yield* batchOf("128", [
          { payableId: bill, amount: "100", base: "150" },
          { payableId: counter, kind: "credit", amount: "20", base: "30" },
        ]);
        expect(yield* after(PaymentBatchEvent.Completed, completedOf(batch))).toEqual({
          "bills.payable": "120",
          "payables.bank": "-128",
          "exchange.loss": "8",
        });
        // What comes back takes back the difference too.
        const returned = {
          ...PaymentBatchEvent.payloadOf(batch),
          paymentId: payment.id,
          payeeId: payment.payeeId,
          on: day("2026-07-22"),
          amount: payment.amount,
        };
        expect(yield* after(PaymentBatchEvent.PaymentReturned, returned)).toEqual({});
      }),
    ),
  );

  it.effect("gains when it cost less", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { batch } = yield* batchOf("128", [{ payableId: bill, amount: "80", base: "130" }]);
        expect(yield* after(PaymentBatchEvent.Completed, completedOf(batch))).toEqual({
          "bills.payable": "130",
          "payables.bank": "-128",
          "exchange.gain": "-2",
        });
      }),
    ),
  );

  it.effect("comes off the account of what the payee is, and the rest off the other", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { id: accountId } = yield* newAccount("related", "liability");
        yield* AccountMappings.AccountMappings.use((mappings) =>
          mappings.set({
            rules: [{ purpose: billed, when: { partyCategory: "related-party" }, accountId }],
          }),
        );
        const { batch } = yield* batchOf("128", [
          { payableId: related, amount: "50", base: "80" },
          { payableId: bill, amount: "30", base: "48" },
        ]);
        expect(yield* after(PaymentBatchEvent.Completed, completedOf(batch))).toEqual({
          related: "80",
          "bills.payable": "48",
          "payables.bank": "-128",
        });
      }),
    ),
  );

  it.effect("waits until the host says what a document's payables were posted to", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { batch } = yield* batchOf("128", [{ payableId: wages, amount: "80", base: "128" }]);
        expect(yield* after(PaymentBatchEvent.Completed, completedOf(batch))).toEqual([
          expect.stringContaining("Payslip"),
        ]);
      }),
    ),
  );
});
