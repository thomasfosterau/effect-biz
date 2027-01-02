/** Unit: what the ledger says of a bill, with a stand-in for what it is for and a ledger in memory. */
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
import * as Bill from "../../src/bills/Bill.ts";
import * as BillEvent from "../../src/bills/BillEvent.ts";
import * as Bills from "../../src/bills/Bills.ts";
import * as ClearingEvent from "../../src/bills/ClearingEvent.ts";
import * as LedgerLink from "../../src/bills/LedgerLink.ts";
import * as BizError from "../../src/BizError.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as Products from "../../src/catalogue/Products.ts";
import * as Dispatcher from "../../src/Dispatcher.ts";
import type * as DomainEvent from "../../src/DomainEvent.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import { happened } from "../../src/internal/service.ts";
import * as InventoryLedgerLink from "../../src/inventory/LedgerLink.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Outbox from "../../src/Outbox.ts";
import * as MatchData from "../../src/purchasing/MatchData.ts";
import * as Receiving from "../../src/purchasing/Receiving.ts";
import * as Rate from "../../src/Rate.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import * as TaxAccounts from "../../src/tax/TaxAccounts.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { AUD, day, decimal, money, percent } from "../catalogue/fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { codeOf } from "../tax/fixtures.ts";

interface Kept {
  readonly bill: Bill.Bill;
  readonly order: MatchData.MatchData;
  readonly product: Product.Product;
}

/** What the stand-ins answer with. */
const kept = Ref.makeUnsafe(Option.none<Kept>());

const answer = <A>(pick: (kept: Kept) => A) =>
  Effect.flatMap(Ref.get(kept), (found) =>
    Effect.fromOption(
      Option.map(found, pick),
      () => new BizError.NotFound({ entity: Bill.ENTITY, id: "none" }),
    ),
  );

const services = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(Bills.Bills)({ get: () => answer(({ bill }) => bill) }),
      Layer.mock(Receiving.Receiving)({ matchData: () => answer(({ order }) => order) }),
      Layer.mock(Products.Products)({
        find: () =>
          Effect.orDie(answer(({ product }) => ({ items: [product], nextCursor: Option.none() }))),
      }),
      Authorization.layerPermissive,
    ),
  ),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

/** A bill for goods of 40 that are kept in stock, their freight of 5, and 10 for something else. */
const billOf = Effect.fnUntraced(function* (kind: Bill.Kind, amounts = ["40", "5", "10"]) {
  const companyId = yield* Tenancy.currentCompany;
  const sample = yield* sampleOf(Bill.Bill);
  const product = yield* sampleOf(Product.Product);
  const variant = yield* sampleOf(Product.Product.fields.variants.value);
  const match = yield* sampleOf(MatchData.MatchData);
  const matched = yield* sampleOf(MatchData.MatchLine);
  const line = yield* sampleOf(Bill.BillLine);
  const order = { ...match, lines: [{ ...matched, kind: "goods" as const }] };
  const link = (part: Bill.Part) =>
    Option.some({ orderId: order.orderId, lineId: matched.lineId, part });
  const lines = Array.map(
    [link("goods"), link("freight"), Option.none()],
    (linked, index) =>
      new Bill.BillLine({
        ...fieldsOf(line),
        id: Bill.LineId.make(`0190a6e4-1c2d-7abc-8def-0000000000c${index}`),
        order: linked,
        variantId: Option.some(variant.id),
        amount: money(amounts[index] ?? "0"),
        accountCategory: Option.none(),
      }),
  );
  const tax = yield* Effect.fromResult(
    Calculation.calculate(
      Array.map(lines, ({ id, amount }) => ({
        id,
        amount,
        code: codeOf(1),
        percentage: percent("10"),
      })),
      { currency: AUD, isTaxInclusive: false, basis: "line", mode: "half-from-zero" },
    ),
  );
  const rate = new ExchangeRate.ExchangeRate({
    from: AUD,
    to: AUD,
    rate: new Rate.Rate({ value: decimal("1") }),
    on: day("2026-06-30"),
    source: "test",
  });
  const base = yield* Effect.fromResult(Conversion.convert(tax, rate, "half-from-zero"));
  const bill = new Bill.Bill({
    ...fieldsOf(sample),
    companyId,
    number: NumberSequence.DocumentNumber.make("B-0001"),
    kind,
    date: day("2026-06-30"),
    currency: AUD,
    lines,
    tax,
    total: tax.gross,
    base,
  });
  yield* Ref.set(
    kept,
    Option.some({
      bill,
      order,
      product: new Product.Product({
        ...fieldsOf(product),
        variants: [variant],
        accountCategory: Option.some("crockery"),
      }),
    }),
  );

  return { bill, order, variant };
});

/** Records an event, and hands it to the subscriber. */
const after = Effect.fnUntraced(function* <P>(
  event: DomainEvent.DomainEvent<string, P, unknown>,
  payload: P,
  { id }: Bill.Bill,
) {
  yield* UnitOfWork.transaction(
    EventRecorder.record(happened(event, payload)({ kind: Bill.ENTITY, id, version: 1 })),
  );
  const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postBills], { maxAttempts: 1 });
  yield* dispatcher.drain;
  yield* Effect.forEach(
    yield* Outbox.Outbox.use(({ deadLetters }) => deadLetters),
    ({ error }) => Effect.die(error),
    { concurrency: 1, discard: true },
  );
  const { rows } = yield* Balances.Balances.use((balances) =>
    balances.trialBalance({ asAt: day("2026-07-31") }),
  );

  return Record.fromEntries(
    Array.map(rows, ({ code, debit, credit }) => [
      code,
      BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
    ]),
  );
});

/** An account for everything that is posted, and one for what is spent on crockery. */
const mapAccounts = Effect.fnUntraced(function* () {
  const needs = [
    ...LedgerLink.needs,
    ...Array.filter(
      InventoryLedgerLink.needs,
      ({ purpose }) =>
        purpose === InventoryLedgerLink.purposes.goodsReceived ||
        purpose === InventoryLedgerLink.purposes.landedCost,
    ),
    ...TaxAccounts.needs,
  ];
  const rules = yield* Effect.forEach(
    needs,
    ({ purpose, kinds }) =>
      Effect.map(newAccount(purpose, kinds[0]), ({ id: accountId }) => ({ purpose, accountId })),
    { concurrency: 1 },
  );
  const { id: accountId } = yield* newAccount("crockery", "expense");
  yield* AccountMappings.AccountMappings.use((mappings) =>
    mappings.set({
      rules: [
        ...rules,
        {
          purpose: LedgerLink.purposes.expense,
          when: { productCategory: "crockery" },
          accountId,
        },
      ],
    }),
  );
});

layer(services, { buildPerTest: true })("a bill in the ledger", (it) => {
  it.effect("is posted to what each line is for, and taken back", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { bill } = yield* billOf("bill");
        const charged = BillEvent.chargedOf(bill);
        expect(yield* after(BillEvent.Approved, charged, bill)).toEqual({
          "bills.payable": "-60.5",
          "inventory.goods-received": "40",
          "inventory.landed-cost": "5",
          crockery: "10",
          "tax.paid": "5.5",
        });
        expect(yield* after(BillEvent.Voided, { ...charged, wasApproved: true }, bill)).toEqual({});
      }),
    ),
  );

  it.effect("is the other way around when it is a credit note", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { bill } = yield* billOf("credit");
        expect(yield* after(BillEvent.Approved, BillEvent.chargedOf(bill), bill)).toMatchObject({
          "bills.payable": "60.5",
          "inventory.goods-received": "-40",
        });
      }),
    ),
  );

  it.effect("is not there when it comes to nothing, or was never approved", () =>
    inCompany(
      Effect.gen(function* () {
        const { bill: free } = yield* billOf("bill", ["0", "0", "0"]);
        const nothing = BillEvent.chargedOf(free);
        expect(yield* after(BillEvent.Approved, nothing, free)).toEqual({});
        expect(yield* after(BillEvent.Voided, { ...nothing, wasApproved: true }, free)).toEqual({});
        const { bill } = yield* billOf("bill");
        expect(
          yield* after(
            BillEvent.Voided,
            { ...BillEvent.chargedOf(bill), wasApproved: false },
            bill,
          ),
        ).toEqual({});
      }),
    ),
  );

  it.effect("is put right by what its goods came at", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapAccounts();
        const { bill, order, variant } = yield* billOf("bill");
        const line = Array.head(order.lines);
        const varied = {
          companyId: bill.companyId,
          orderId: order.orderId,
          date: bill.date,
          lines: Array.map(Option.toArray(line), ({ lineId }) => ({
            lineId,
            variantId: Option.some(variant.id),
            dimensions: {},
            amount: money("-4"),
          })),
        };
        expect(yield* after(ClearingEvent.Varied, varied, bill)).toEqual({
          "inventory.goods-received": "-4",
          "bills.price-variance": "4",
        });
      }),
    ),
  );

  it.effect("keeps the period of each of its journals from closing", () =>
    inCompany(
      Effect.gen(function* () {
        const { bill, order } = yield* billOf("bill");
        const { events } = yield* LedgerLink.poster;
        const charged = BillEvent.chargedOf(bill);
        const { companyId, date } = bill;
        const varied = { companyId, orderId: order.orderId, date, lines: [] };
        yield* UnitOfWork.transaction(
          Effect.forEach(
            [
              happened(BillEvent.Approved, charged),
              happened(ClearingEvent.Varied, varied),
              happened(BillEvent.Voided, { ...charged, wasApproved: true }),
            ],
            (event) => EventRecorder.record(event({ kind: Bill.ENTITY, id: bill.id, version: 1 })),
            { concurrency: 1, discard: true },
          ),
        );
        const waiting = yield* Ref.make<ReadonlyArray<unknown>>([]);
        const spy: Subscriber.Subscriber = {
          name: "test.spy",
          types: Array.map(events, ({ type }) => type),
          handle: (envelope) =>
            Effect.forEach(
              Array.filter(events, ({ type }) => type === envelope.type),
              ({ dateOf }) =>
                Effect.flatMap(dateOf(envelope), (on) => Ref.update(waiting, Array.append(on))),
              { concurrency: 1, discard: true },
            ),
        };
        const dispatcher = yield* Dispatcher.make([spy]);
        yield* dispatcher.drain;
        // The bill's own day, but for the one that takes it back.
        expect(yield* Ref.get(waiting)).toEqual(
          Array.map([date, date, day("1970-01-01")], Option.some),
        );
      }),
    ),
  );
});
