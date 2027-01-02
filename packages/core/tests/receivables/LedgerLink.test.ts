/** Unit: what is posted of payments, to a ledger in memory. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Currency from "../../src/Currency.ts";
import * as Dispatcher from "../../src/Dispatcher.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import type { Decided } from "../../src/internal/service.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as ExchangeAccounts from "../../src/ledger/ExchangeAccounts.ts";
import * as InvoiceLedgerLink from "../../src/invoicing/LedgerLink.ts";
import type * as Money from "../../src/Money.ts";
import * as Outbox from "../../src/Outbox.ts";
import * as Allocation from "../../src/receivables/Allocation.ts";
import * as CustomerPayment from "../../src/receivables/CustomerPayment.ts";
import * as Books from "../../src/receivables/internal/books.ts";
import * as PaymentRules from "../../src/receivables/internal/payments.ts";
import * as LedgerLink from "../../src/receivables/LedgerLink.ts";
import * as Receivable from "../../src/receivables/Receivable.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { AUD, day, money } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";
import { sampleOf } from "../provider.fixtures.ts";

const USD = Currency.make("USD");
const today = day("2026-07-20");
const stamp = { at: audit.createdAt, by: "ana" };
const receivableId = (digit: number) =>
  Receivable.ReceivableId.make(`0190a6e4-1c2d-7abc-8def-0000000000b${digit}`);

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

const ledger = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(Authorization.layerPermissive),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

const tell = (kind: string, id: string, { events }: Pick<Decided<unknown>, "events">) =>
  UnitOfWork.transaction(
    Effect.forEach(events, (event) => EventRecorder.record(event({ kind, id, version: 1 })), {
      concurrency: 1,
      discard: true,
    }),
  );

/** Says what became of the allocations in some books. */
const tellAllocations = (books: Books.Books) =>
  Effect.forEach(
    Books.writesOf(books).allocations,
    ({ decided }) => tell(Allocation.ENTITY, decided.next.id, decided),
    { concurrency: 1, discard: true },
  );

const mapAccounts = Effect.fnUntraced(function* () {
  const { id: related } = yield* newAccount("related", "asset");
  const rules = yield* Effect.forEach(
    [...InvoiceLedgerLink.needs.slice(0, 1), ...LedgerLink.needs, ...ExchangeAccounts.needs],
    ({ purpose, kinds }) =>
      Effect.map(newAccount(purpose, kinds[0]), ({ id: accountId }) => ({ purpose, accountId })),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) =>
    mappings.set({
      rules: [
        ...rules,
        {
          purpose: InvoiceLedgerLink.purposes.receivable,
          when: { partyCategory: "related-party" },
          accountId: related,
        },
      ],
    }),
  );
});

/** What is left on each account, debits less credits, once everything told is posted. */
const posted = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postPayments], { maxAttempts: 1 });
  yield* dispatcher.drain;
  const dead = yield* Outbox.Outbox.use(({ deadLetters }) => deadLetters);
  const { rows } = yield* Balances.Balances.use(({ trialBalance }) =>
    trialBalance({ asAt: day("2026-07-31") }),
  );

  return [
    ...Array.map(
      rows,
      ({ code, debit, credit }) =>
        `${code} ${BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount))}`,
    ),
    ...Array.map(dead, () => "refused"),
  ];
});

layer(ledger, { buildPerTest: true })("a payment in the ledger", (it) => {
  it.effect("is posted with what the rate did since the invoice, and taken back", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const companyId = yield* Tenancy.currentCompany;
        const decided = yield* paying("payment", money("10", USD), money("14"));
        const payment = new CustomerPayment.CustomerPayment({
          ...fieldsOf(decided.next),
          companyId,
        });
        const recorded = PaymentRules.recorded(fieldsOf(payment));
        const own = PaymentRules.receivableFrom(recorded.next, receivableId(1));
        // It is owed at 1.5, and paid at 1.4.
        const owed = {
          ...own,
          id: receivableId(2),
          kind: "owed" as const,
          base: money("15"),
        };
        const books = yield* Effect.fromResult(
          Books.allocate(Books.record(Books.record(Books.open([]), own), owed), {
            id: Allocation.AllocationId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
            owedId: owed.id,
            creditId: own.id,
            amount: Option.none(),
            on: Option.none(),
            today,
            audit,
          }),
        );
        yield* tell(CustomerPayment.ENTITY, payment.id, recorded);
        yield* tellAllocations(books);
        expect(yield* posted()).toEqual([
          "exchange.loss 1",
          "invoicing.receivable -15",
          "receivables.bank 14",
        ]);

        const voided = yield* Effect.fromResult(
          PaymentRules.voided(recorded.next, stamp, Option.none(), today),
        );
        const { allocations, receivables } = Books.writesOf(books);
        const undone = Array.reduce(
          allocations,
          Books.open(Array.map(receivables, ({ decided: { next } }) => next)),
          (all, { decided: { next } }) => Books.undo(all, next, voided.takenBack),
        );
        yield* tellAllocations(undone);
        yield* tell(CustomerPayment.ENTITY, payment.id, voided);
        expect(yield* posted()).toEqual([]);
      }),
    ),
  );

  it.effect("moves between the accounts of two categories, each side at its own rate", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const companyId = yield* Tenancy.currentCompany;
        const { next } = yield* paying("payment", money("10", USD), money("14"));
        const recorded = PaymentRules.recorded({
          ...fieldsOf(next),
          companyId,
          accountCategory: Option.none(),
        });
        const own = PaymentRules.receivableFrom(recorded.next, receivableId(1));
        const owed = {
          ...own,
          id: receivableId(2),
          kind: "owed" as const,
          base: money("15"),
          accountCategory: Option.some("related-party"),
        };
        const books = yield* Effect.fromResult(
          Books.allocate(Books.record(Books.record(Books.open([]), own), owed), {
            id: Allocation.AllocationId.make("0190a6e4-1c2d-7abc-8def-0000000000c1"),
            owedId: owed.id,
            creditId: own.id,
            amount: Option.none(),
            on: Option.none(),
            today,
            audit,
          }),
        );
        yield* tell(CustomerPayment.ENTITY, next.id, recorded);
        yield* tellAllocations(books);
        // The invoice was posted to the related account by invoicing, and is taken off it.
        expect(yield* posted()).toEqual(["exchange.loss 1", "receivables.bank 14", "related -15"]);
      }),
    ),
  );

  it.effect("is the other way round for a refund, and waits for its account", () =>
    inCompany(
      Effect.gen(function* () {
        const companyId = yield* Tenancy.currentCompany;
        const { next } = yield* paying("refund", money("20"), money("20"));
        const refund = PaymentRules.recorded({ ...fieldsOf(next), companyId });
        expect(PaymentRules.receivableFrom(refund.next, receivableId(1)).kind).toBe("owed");
        yield* tell(CustomerPayment.ENTITY, next.id, refund);
        expect(yield* posted()).toEqual(["refused"]);
        yield* mapAccounts();
        const outbox = yield* Outbox.Outbox;
        yield* Effect.forEach(yield* outbox.deadLetters, outbox.redeliver, { concurrency: 1 });
        expect(yield* posted()).toEqual(["invoicing.receivable 20", "receivables.bank -20"]);
      }),
    ),
  );
});
