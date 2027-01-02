/** Unit: what a move adds to the report of what moved, over stand-ins for stock and the store. */
import { it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Dispatcher from "../../src/Dispatcher.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import * as Id from "../../src/Id.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Location from "../../src/inventory/Location.ts";
import * as Stock from "../../src/inventory/Stock.ts";
import * as StockEvent from "../../src/inventory/StockEvent.ts";
import * as StockMove from "../../src/inventory/StockMove.ts";
import type * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as StockReports from "../../src/inventory/StockReports.ts";
import * as Warehouse from "../../src/inventory/Warehouse.ts";
import type * as Report from "../../src/Report.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { day, quantity } from "../catalogue/fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-${last.padStart(12, "0")}`;
const shelf = (warehouse: string, location: string): StockRecord.Place => ({
  _tag: "Location",
  warehouseId: Warehouse.WarehouseId.make(idOf(warehouse)),
  locationId: Location.LocationId.make(idOf(location)),
});
const supplier: StockRecord.Place = { _tag: "Outside", outside: "supplier" };
const customer: StockRecord.Place = { _tag: "Outside", outside: "customer" };

it.effect("a move counts where it leaves a warehouse, and where it enters one", () =>
  Effect.gen(function* () {
    const sample = yield* sampleOf(StockMove.StockMove);
    const shown = (from: StockRecord.Place, to: StockRecord.Place) =>
      Array.map(
        StockReports.factsOf(
          new StockMove.StockMove({ ...fieldsOf(sample), quantity: quantity("3"), from, to }),
          day("2027-01-31"),
        ),
        (fact) => [
          fact.warehouseId.slice(-1),
          fact.month,
          ...Array.map([fact.in, fact.out, fact.change], BigDecimal.format),
        ],
      );

    expect(shown(supplier, shelf("1", "1"))).toEqual([["1", "2027-01", "3", "0", "3"]]);
    expect(shown(shelf("1", "1"), customer)).toEqual([["1", "2027-01", "0", "3", "-3"]]);
    expect(shown(shelf("1", "1"), shelf("2", "2"))).toEqual([
      ["1", "2027-01", "0", "3", "-3"],
      ["2", "2027-01", "3", "0", "3"],
    ]);
    // From one shelf to another of the same warehouse, it neither leaves nor enters.
    expect(shown(shelf("1", "1"), shelf("1", "2"))).toEqual([]);
  }),
);

/** What the stand-ins keep: the moves there are, and the facts written. */
const moves = Ref.makeUnsafe(Array.empty<StockMove.StockMove>());
const written = Ref.makeUnsafe(
  HashMap.empty<string, Report.Source<StockReports.Movements>["facts"]>(),
);

const standIns = Layer.mergeAll(
  Layer.mock(Stock.Stock)({
    moves: ({ eq }) =>
      Effect.map(Ref.get(moves), (all) => ({
        items: Array.filter(
          all,
          ({ postingId }) => eq?.postingId === undefined || eq.postingId === postingId,
        ),
        nextCursor: Option.none(),
      })),
  }),
  Layer.succeed(StockReports.StockReportStore, {
    movements: {
      write: (_, sources) =>
        Ref.update(written, (all) =>
          Array.reduce(sources, all, (facts, each) => HashMap.set(facts, each.id, each.facts)),
        ),
      rows: () => Effect.succeed({ items: [], nextCursor: Option.none() }),
    },
  }),
  Subscriber.layerInboxMemory,
).pipe(Layer.provideMerge(host));

/** Something moves, and an event says so. */
const receive = Effect.fnUntraced(function* () {
  const companyId = yield* Tenancy.currentCompany;
  const postingId = yield* Id.generate(StockMove.PostingId);
  const move = new StockMove.StockMove({
    ...fieldsOf(yield* sampleOf(StockMove.StockMove)),
    id: yield* Id.generate(StockMove.MoveId),
    companyId,
    postingId,
    from: supplier,
    to: shelf("1", "1"),
    postedAt: yield* DateTime.now,
  });
  yield* Ref.update(moves, Array.append(move));
  yield* UnitOfWork.transaction(
    EventRecorder.record(
      StockEvent.Posted.of({
        aggregate: { kind: StockEvent.AGGREGATE, id: postingId, version: 1 },
        payload: {
          companyId,
          postingId,
          kind: move.kind,
          source: Option.none(),
          moves: [],
          negative: [],
        },
      }),
    ),
  );
});

layer(standIns)("the report of what moved", (it) => {
  it.effect("has each move on its day where the company is, and a rebuild writes the same", () =>
    inCompany(
      Effect.gen(function* () {
        yield* receive();
        // Still the first in UTC, and the second in Sydney.
        yield* TestClock.adjust("20 hours");
        yield* receive();
        const dispatcher = yield* Dispatcher.make([yield* StockReports.projectMovements]);
        yield* dispatcher.drain;
        const fed = yield* Ref.get(written);
        const days = Array.map(Array.flatten(Array.fromIterable(HashMap.values(fed))), (fact) =>
          String(fact.day),
        );
        expect(Array.sort(days, Order.String)).toEqual(["1970-01-01", "1970-01-02"]);

        yield* Ref.set(written, HashMap.empty());
        const companyId = yield* Tenancy.currentCompany;
        expect(yield* StockReports.rebuildMovements(companyId)).toBe(2);
        expect(yield* Ref.get(written)).toEqual(fed);
      }),
    ),
  );
});
