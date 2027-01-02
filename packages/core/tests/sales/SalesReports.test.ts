/** Unit: what an order adds to the report of what was ordered, over stand-ins for orders and the store. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Dispatcher from "../../src/Dispatcher.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import * as Id from "../../src/Id.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import type * as Report from "../../src/Report.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesOrderEvent from "../../src/sales/SalesOrderEvent.ts";
import * as SalesOrders from "../../src/sales/SalesOrders.ts";
import * as SalesReports from "../../src/sales/SalesReports.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { money, quantity } from "../catalogue/fixtures.ts";
import { host, inCompany } from "../ledger/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

/** What the stand-ins keep: the orders there are, and the facts written. */
const stored = Ref.makeUnsafe(HashMap.empty<SalesOrder.SalesOrderId, SalesOrder.SalesOrder>());
const written = Ref.makeUnsafe(
  HashMap.empty<string, Report.Source<SalesReports.Bookings>["facts"]>(),
);

const standIns = Layer.mergeAll(
  Layer.mock(SalesOrders.SalesOrders)({
    get: (id) =>
      Effect.flatMap(Ref.get(stored), (all) =>
        Effect.orDie(Effect.fromOption(HashMap.get(all, id))),
      ),
    find: () =>
      Effect.map(Ref.get(stored), (all) => ({
        items: Array.fromIterable(HashMap.values(all)),
        nextCursor: Option.none(),
      })),
  }),
  Layer.succeed(SalesReports.SalesReportStore, {
    bookings: {
      write: (_, sources) =>
        Ref.update(written, (all) =>
          Array.reduce(sources, all, (facts, each) => HashMap.set(facts, each.id, each.facts)),
        ),
      rows: () => Effect.succeed({ items: [], nextCursor: Option.none() }),
    },
  }),
  Subscriber.layerInboxMemory,
).pipe(Layer.provideMerge(host));

/** An order of three things and of one that was cancelled, which an event says changed. */
const order = Effect.fnUntraced(function* (isConfirmed: boolean) {
  const sample = yield* sampleOf(SalesOrder.SalesOrder);
  const line = yield* sampleOf(SalesOrder.OrderLine);
  const lineOf = (amount: string, total: string) =>
    new SalesOrder.OrderLine({
      ...fieldsOf(line),
      variantId: Option.none(),
      quantity: quantity(amount, "HUR"),
      total: money(total),
    });
  const at = yield* DateTime.now;
  const next = new SalesOrder.SalesOrder({
    ...fieldsOf(sample),
    id: yield* Id.generate(SalesOrder.SalesOrderId),
    companyId: yield* Tenancy.currentCompany,
    isTaxInclusive: true,
    lines: [lineOf("3", "30"), lineOf("0", "0")],
    confirmed: isConfirmed ? Option.some({ at, by: "ana", reason: Option.none() }) : Option.none(),
  });
  yield* Ref.update(stored, HashMap.set(next.id, next));
  yield* UnitOfWork.transaction(
    EventRecorder.record(
      SalesOrderEvent.Updated.of({
        aggregate: { kind: SalesOrder.ENTITY, id: next.id, version: 1 },
        payload: SalesOrderEvent.payloadOf(next),
      }),
    ),
  );

  return next.id;
});

layer(standIns)("the report of what was ordered", (it) => {
  it.effect("has what is left of each confirmed order, and a rebuild writes the same", () =>
    inCompany(
      Effect.gen(function* () {
        // Still the first in UTC, and the second in Sydney.
        yield* TestClock.adjust("20 hours");
        const draft = yield* order(false);
        const confirmed = yield* order(true);
        const dispatcher = yield* Dispatcher.make([yield* SalesReports.projectBookings]);
        yield* dispatcher.drain;
        const fed = yield* Ref.get(written);
        const factsOf = (id: string) =>
          Array.map(Array.flatten(Array.fromOption(HashMap.get(fed, id))), (fact) => [
            fact.day,
            fact.month,
            fact.prices,
            Option.isNone(fact.variantId),
            ...Array.map([fact.quantity, fact.amount], BigDecimal.format),
          ]);
        expect(factsOf(draft)).toEqual([]);
        expect(factsOf(confirmed)).toEqual([
          ["1970-01-02", "1970-01", "tax-inclusive", true, "3", "30"],
        ]);

        yield* Ref.set(written, HashMap.empty());
        const companyId = yield* Tenancy.currentCompany;
        expect(yield* SalesReports.rebuildBookings(companyId)).toBe(2);
        expect(yield* Ref.get(written)).toEqual(fed);
      }),
    ),
  );
});
