/** Unit: which accounts each kind of entry is posted to, with stand-ins for stock and a ledger in memory. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as Authorization from "../../src/Authorization.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as Dispatcher from "../../src/Dispatcher.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import * as Id from "../../src/Id.ts";
import * as DailyJournals from "../../src/inventory/DailyJournals.ts";
import * as LedgerLink from "../../src/inventory/LedgerLink.ts";
import * as Location from "../../src/inventory/Location.ts";
import * as Stock from "../../src/inventory/Stock.ts";
import * as StockMove from "../../src/inventory/StockMove.ts";
import type * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as ValuationEntry from "../../src/inventory/ValuationEntry.ts";
import * as ValuationEvent from "../../src/inventory/ValuationEvent.ts";
import * as Valuations from "../../src/inventory/Valuations.ts";
import * as Warehouse from "../../src/inventory/Warehouse.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as Outbox from "../../src/Outbox.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { day, decimal, money, quantity } from "../catalogue/fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";

/** What the stand-ins answer with. */
const kept = Ref.makeUnsafe({
  moves: Array.empty<StockMove.StockMove>(),
  entries: Array.empty<ValuationEntry.ValuationEntry>(),
});

const pageOf = <A>(items: ReadonlyArray<A>) => ({ items, nextCursor: Option.none() });

/** Collects what is posted from the second day on, in memory. */
const layerCollected = Layer.effect(
  DailyJournals.CollectedPostings,
  Effect.map(Ref.make(Array.empty<DailyJournals.Batch>()), (days) => {
    const of = (date: string) =>
      Effect.map(
        Ref.get(days),
        Array.findFirst((each) => each.date === date),
      );
    return {
      eachOn: (date) =>
        Effect.succeed(DailyJournals.eachOn([{ from: day("1970-01-02"), each: "day" }], date)),
      collect: (date, parts) =>
        Ref.update(days, (all) => [
          ...Array.filter(all, (each) => each.date !== date),
          {
            date,
            number: 1,
            parts: Array.reduce(
              Array.filter(all, (each) => each.date === date),
              DailyJournals.addParts([], parts),
              (sum, each) => DailyJournals.addParts(each.parts, sum),
            ),
          },
        ]),
      waiting: (to) =>
        Effect.map(Ref.get(days), (all) =>
          Array.filter(
            Array.map(all, ({ date }) => date),
            (date) => date <= to,
          ),
        ),
      take: of,
      settle: ({ date }) =>
        Ref.update(
          days,
          Array.filter((each) => each.date !== date),
        ),
    };
  }),
);

const linked = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(Stock.Stock)({
        moves: () => Effect.map(Ref.get(kept), ({ moves }) => pageOf(moves)),
      }),
      Layer.mock(Valuations.Valuations)({
        entries: () => Effect.map(Ref.get(kept), ({ entries }) => pageOf(entries)),
      }),
      layerCollected,
      Authorization.layerPermissive,
    ),
  ),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

const outside = (what: StockRecord.Outside): StockRecord.Place => ({
  _tag: "Outside",
  outside: what,
});

/** Each kind of entry, for an amount of its own: a power of two, so that no two sums are alike. */
const cases = [
  ["in", "receipt", "supplier", "1"],
  ["out", "issue", "customer", "-2"],
  ["out", "return", "supplier", "-4"],
  ["in", "return", "customer", "8"],
  ["out", "adjustment", "adjustment", "-16"],
  ["out", "scrap", "adjustment", "-32"],
  ["out", "production-consume", "production", "-64"],
  ["in", "production-output", "production", "128"],
  ["out", "transfer", "supplier", "-256"],
  ["landed", "receipt", "supplier", "512"],
  ["true-up", "receipt", "supplier", "-1024"],
  ["revaluation", undefined, "adjustment", "2048"],
] as const;

type Case = (typeof cases)[number];

/** Has the stand-ins keep an entry of a case and its move, and says so in an event of its own. */
const happen = Effect.fnUntraced(function* ([kind, moveKind, place, total]: Case) {
  const companyId = yield* Tenancy.currentCompany;
  const postingId = yield* Id.generate(StockMove.PostingId);
  const moveId = yield* Id.generate(StockMove.MoveId);
  const variantId = yield* Id.generate(Product.VariantId);
  const postedAt = yield* DateTime.now;
  const audit = yield* Audit.created;
  const move = new StockMove.StockMove({
    id: moveId,
    companyId,
    postingId,
    kind: moveKind ?? "adjustment",
    variantId,
    lotId: Option.none(),
    quantity: quantity("1"),
    entered: quantity("1"),
    from: outside(place),
    to: {
      _tag: "Location",
      warehouseId: yield* Id.generate(Warehouse.WarehouseId),
      locationId: yield* Id.generate(Location.LocationId),
    },
    source: Option.none(),
    reason: Option.none(),
    reversesId: Option.none(),
    postedAt,
    audit,
  });
  const source = Option.some({ kind: "Case", id: `${kind} ${moveKind} ${place}` });
  const entry = new ValuationEntry.ValuationEntry({
    id: yield* Id.generate(ValuationEntry.EntryId),
    companyId,
    variantId,
    kind,
    moveId: Option.some(moveId),
    moveKind: Option.fromUndefinedOr(moveKind),
    method: "fifo",
    quantity: decimal("1"),
    unitCost: money("1"),
    total: money(total),
    variance: money("0"),
    isProvisional: false,
    accountCategory: Option.none(),
    source,
    postedAt,
    audit,
  });
  yield* Ref.update(kept, ({ moves, entries }) => ({
    moves: [...moves, move],
    entries: [...entries, entry],
  }));
  yield* UnitOfWork.transaction(
    EventRecorder.record(
      ValuationEvent.Posted.of({
        aggregate: { kind: ValuationEvent.AGGREGATE, id: postingId, version: 1 },
        payload: { companyId, source, entries: [ValuationEvent.entryOf(entry)] },
      }),
    ),
  );
});

/** Maps an account named for it to each purpose, with nothing posted yet. */
const mapEverything = Effect.fnUntraced(function* () {
  yield* Ref.set(kept, { moves: [], entries: [] });
  const mappings = yield* AccountMappings.AccountMappings;
  const accounts = yield* Effect.forEach(
    LedgerLink.needs,
    ({ purpose, kinds }) => newAccount(purpose.replace("inventory.", ""), kinds[0]),
    { concurrency: 1 },
  );
  yield* mappings.set({
    rules: Array.zipWith(LedgerLink.needs, accounts, ({ purpose }, { id: accountId }) => ({
      purpose,
      accountId,
    })),
  });
});

/** What each account comes to. */
const balances = Effect.map(
  Balances.Balances.use(({ trialBalance }) => trialBalance()),
  ({ rows }) =>
    Record.fromEntries(
      Array.map(rows, ({ code, debit, credit }) => [
        code,
        BigDecimal.format(BigDecimal.subtract(debit.amount, credit.amount)),
      ]),
    ),
);

/** Every case, posted. */
const everything = {
  stock: "1299",
  "goods-received": "3",
  "cost-of-goods-sold": "1018",
  adjustment: "16",
  scrap: "32",
  "work-in-progress": "-64",
  transfer: "256",
  "landed-cost": "-512",
  revaluation: "-2048",
};

/** Has a subscriber post every case, and gives what failed. */
const post = Effect.fnUntraced(function* (subscriber: Subscriber.Subscriber) {
  yield* Effect.forEach(cases, happen, { concurrency: 1, discard: true });
  const dispatcher = yield* Dispatcher.make([subscriber], { maxAttempts: 1 });
  yield* dispatcher.drain;
  return yield* Outbox.Outbox.use(({ deadLetters }) => deadLetters);
});

layer(linked, { buildPerTest: true })("stock in a ledger", (it) => {
  it.effect("posts each kind of entry to the account across from stock, and agrees with it", () =>
    inCompany(
      Effect.gen(function* () {
        yield* mapEverything();
        expect(yield* post(yield* LedgerLink.postValuations)).toEqual([]);
        expect(yield* balances).toEqual(everything);
        const after = yield* LedgerLink.reconcile();
        expect(BigDecimal.format(after.valuation.amount)).toBe("1299");
        expect(after.differences).toEqual([]);
      }),
    ),
  );

  it.effect("posts what waits by document, and a day's together, as the company chose", () =>
    inCompany(
      Effect.gen(function* () {
        const subscriber = yield* LedgerLink.postValuationsAsChosen;
        const { collected } = yield* LedgerLink.posterAsChosen;
        const waiting = Effect.map(
          collected?.(day("1970-01-31")) ?? expect.unreachable("It says nothing of what waits"),
          Array.map(({ source }) => source.entityId),
        );
        yield* mapEverything();
        expect(yield* post(subscriber)).toEqual([]);
        expect(yield* waiting).toEqual([]);
        yield* TestClock.adjust("2 days");
        expect(yield* post(subscriber)).toEqual([]);
        expect(yield* balances).toEqual(everything);
        expect((yield* LedgerLink.reconcile()).differences).toHaveLength(cases.length);
        expect(yield* waiting).toEqual(["1970-01-03"]);
        expect(yield* LedgerLink.postDays()).toEqual([]);
        yield* TestClock.adjust("1 day");
        expect(yield* LedgerLink.postDays()).toHaveLength(1);
        expect((yield* LedgerLink.reconcile()).differences).toEqual([]);
        expect(yield* waiting).toEqual([]);
        expect(yield* balances).toEqual(
          Record.map(everything, (amount) =>
            BigDecimal.format(BigDecimal.sum(decimal(amount), decimal(amount))),
          ),
        );
      }),
    ),
  );
});
