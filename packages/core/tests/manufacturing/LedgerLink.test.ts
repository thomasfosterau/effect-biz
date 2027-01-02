/** Unit: what the ledger says of what an order cost, with a stand-in for the orders and a ledger in memory. */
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
import * as Dispatcher from "../../src/Dispatcher.ts";
import * as EventRecorder from "../../src/EventRecorder.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import { happened } from "../../src/internal/service.ts";
import * as InventoryLedgerLink from "../../src/inventory/LedgerLink.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as WaitingPostings from "../../src/ledger/WaitingPostings.ts";
import * as Spending from "../../src/manufacturing/internal/spending.ts";
import * as LedgerLink from "../../src/manufacturing/LedgerLink.ts";
import * as WorkOrder from "../../src/manufacturing/WorkOrder.ts";
import * as WorkOrderCost from "../../src/manufacturing/WorkOrderCost.ts";
import * as WorkOrderEvent from "../../src/manufacturing/WorkOrderEvent.ts";
import * as WorkOrders from "../../src/manufacturing/WorkOrders.ts";
import * as Outbox from "../../src/Outbox.ts";
import * as Subscriber from "../../src/Subscriber.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import * as UnitOfWork from "../../src/UnitOfWork.ts";
import { AUD, day, money } from "../catalogue/fixtures.ts";
import { host, inCompany, newAccount } from "../ledger/fixtures.ts";
import { layerMappings, layerMemory } from "../ledger/provider.ts";
import { sampleOf } from "../provider.fixtures.ts";

/** What the stand-in says was recorded. */
const kept = Ref.makeUnsafe<ReadonlyArray<WorkOrderCost.WorkOrderCost>>([]);

const services = Layer.unwrap(
  Effect.map(LedgerLink.poster, (poster) => WaitingPostings.layer([poster])),
).pipe(
  Layer.provideMerge(layerMappings),
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(WorkOrders.WorkOrders)({
        cost: () =>
          Effect.gen(function* () {
            const order = yield* sampleOf(WorkOrder.WorkOrder);

            return Spending.reportOf(order, yield* Ref.get(kept), [], AUD);
          }),
      }),
      Authorization.layerPermissive,
    ),
  ),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

const line = (
  element: Option.Option<WorkOrderCost.Element>,
  amount: Option.Option<string>,
): WorkOrderCost.Line => ({
  element,
  lineId: Option.none(),
  operation: Option.none(),
  amount: Option.map(amount, (each) => money(each)),
});

/** Records a cost, and the event that says so. */
const recorded = Effect.fnUntraced(function* (
  kind: WorkOrderCost.Kind,
  lines: ReadonlyArray<WorkOrderCost.Line>,
  last: number,
) {
  const companyId = yield* Tenancy.currentCompany;
  const order = new WorkOrder.WorkOrder({
    ...fieldsOf(yield* sampleOf(WorkOrder.WorkOrder)),
    companyId,
  });
  const costId = WorkOrderCost.WorkOrderCostId.make(`0190a6e4-1c2d-7abc-8def-0000000000c${last}`);
  const record = new WorkOrderCost.WorkOrderCost({
    ...fieldsOf(yield* sampleOf(WorkOrderCost.WorkOrderCost)),
    id: costId,
    kind,
    lines,
  });
  yield* Ref.update(kept, Array.append(record));
  yield* UnitOfWork.transaction(
    EventRecorder.record(
      happened(WorkOrderEvent.CostRecorded, { ...WorkOrderEvent.payloadOf(order), costId })({
        kind: WorkOrder.ENTITY,
        id: order.id,
        version: 1,
      }),
    ),
  );
});

/** Has the subscriber post what waits, and says what each account comes to. */
const posted = Effect.fnUntraced(function* () {
  const dispatcher = yield* Dispatcher.make([yield* LedgerLink.postCosts], { maxAttempts: 1 });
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

layer(services, { buildPerTest: true })("what an order cost, in the ledger", (it) => {
  it.effect("goes into work in progress as it is spent, and out as it is expensed", () =>
    inCompany(
      Effect.gen(function* () {
        const wip = InventoryLedgerLink.purposes.workInProgress;
        const needs = [
          ...LedgerLink.needs,
          ...Array.filter(InventoryLedgerLink.needs, ({ purpose }) => purpose === wip),
        ];
        const rules = yield* Effect.forEach(
          needs,
          ({ purpose, kinds }) =>
            Effect.map(newAccount(purpose, kinds[0]), ({ id: accountId }) => ({
              purpose,
              accountId,
            })),
          { concurrency: 1 },
        );
        yield* AccountMappings.AccountMappings.use((mappings) => mappings.set({ rules }));
        const waits = WaitingPostings.WaitingPostings.use(({ list }) => list(day("2100-01-01")));

        yield* recorded(
          "spent",
          [
            line(Option.some("labour"), Option.some("40")),
            line(Option.some("machine"), Option.some("5")),
            line(Option.some("overhead"), Option.some("3")),
            line(Option.some("material"), Option.some("2")),
            // Nobody knows what it cost.
            line(Option.some("material"), Option.none()),
          ],
          1,
        );
        expect(
          Array.map(yield* waits, ({ subscriber, date }) => [subscriber, Option.isSome(date)]),
        ).toEqual([[LedgerLink.NAME, true]]);
        const spent = {
          [LedgerLink.purposes.labour]: "-40",
          [LedgerLink.purposes.machine]: "-5",
          [LedgerLink.purposes.overhead]: "-3",
          [LedgerLink.purposes.consumables]: "-2",
        };
        expect(yield* posted()).toEqual({ ...spent, [wip]: "50" });

        yield* recorded("expensed", [line(Option.none(), Option.some("12"))], 2);
        // Something that has no cost has nothing to post.
        yield* recorded("spent", [line(Option.some("material"), Option.none())], 3);
        expect(yield* posted()).toEqual({
          ...spent,
          [wip]: "38",
          [LedgerLink.purposes.variance]: "12",
        });
        expect(yield* waits).toEqual([]);
      }),
    ),
  );
});
