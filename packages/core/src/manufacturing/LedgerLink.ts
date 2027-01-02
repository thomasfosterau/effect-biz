/**
 * Work orders in the general ledger: a subscriber that records a journal of
 * each cost that is not a move of stock.
 *
 * Inventory posts what an order takes out of stock to work in progress, and
 * what it makes out of it again (`inventory/LedgerLink`). This posts the rest,
 * so that a closed order leaves nothing there:
 *
 * | Purpose | What is posted to it |
 * | --- | --- |
 * | `inventory.work-in-progress` | the other side of each of these |
 * | `manufacturing.labour` | reported time, at what the people cost |
 * | `manufacturing.machine` | reported time, at what running the machines costs |
 * | `manufacturing.overhead` | reported time, at what else a work centre costs |
 * | `manufacturing.consumables` | what orders used that is never kept in stock |
 * | `manufacturing.variance` | what a closed order cost beyond what it made is worth |
 *
 * See {@link postCosts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Company from "../Company.js";
import { dateAt } from "../internal/service.js";
import * as InventoryLedgerLink from "../inventory/LedgerLink.js";
import { postedThatDay } from "../ledger/internal/happening.js";
import * as AccountMapping from "../ledger/AccountMapping.js";
import * as AccountMappings from "../ledger/AccountMappings.js";
import * as JournalLines from "../ledger/JournalLines.js";
import * as JournalRecorder from "../ledger/JournalRecorder.js";
import type * as WaitingPostings from "../ledger/WaitingPostings.js";
import * as Money from "../Money.js";
import * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import * as WorkOrder from "./WorkOrder.js";
import type * as WorkOrderCost from "./WorkOrderCost.js";
import * as WorkOrderEvent from "./WorkOrderEvent.js";
import * as WorkOrders from "./WorkOrders.js";

/** The module that the purposes are of, for `AccountMappings.readiness`. */
export const MODULE = "manufacturing";

const purpose = (name: string) => AccountMapping.Purpose.make(`${MODULE}.${name}`);

/** What manufacturing posts to accounts for, beside inventory's `workInProgress`. */
export const purposes = {
  /** What the people who did the work cost. */
  labour: purpose("labour"),
  /** What running the machines cost. */
  machine: purpose("machine"),
  /** What else the work centres cost. */
  overhead: purpose("overhead"),
  /** What was used that is never kept in stock. */
  consumables: purpose("consumables"),
  /** What a closed order cost beyond what it made is worth. */
  variance: purpose("variance"),
} as const;

/**
 * What manufacturing needs accounts for, for the host's `PostingNeeds.layer`,
 * beside inventory's. A company that makes nothing goes without.
 */
export const needs: ReadonlyArray<AccountMapping.Need> = Array.map(
  [
    { purpose: purposes.labour, kinds: ["expense", "liability"] },
    { purpose: purposes.machine, kinds: ["expense", "liability"] },
    { purpose: purposes.overhead, kinds: ["expense", "liability"] },
    { purpose: purposes.consumables, kinds: ["expense", "asset"] },
    { purpose: purposes.variance, kinds: ["expense", "income"] },
  ] as const,
  (each) => ({ ...each, module: MODULE, isOptional: true }),
);

/** The subscriber's name, and that of the system principal it posts as. */
export const NAME = "manufacturing.post-costs";

/** What a line is posted to work in progress from. */
const purposeOf = ({ element }: WorkOrderCost.Line) =>
  Option.match(element, {
    onNone: () => purposes.variance,
    onSome: (each) => (each === "material" ? purposes.consumables : purposes[each]),
  });

/** What a record comes to for each purpose, which adds up to zero. */
const partsOf = (
  { kind, lines }: WorkOrderCost.WorkOrderCost,
  warehouse: string,
): ReadonlyArray<JournalLines.Part> =>
  Array.flatMap(lines, (line) =>
    Array.flatMap(Option.toArray(line.amount), ({ amount, currency }) => {
      // What is spent goes into work in progress, and closing takes the difference out.
      const entering = kind === "spent" ? amount : BigDecimal.negate(amount);
      const facts = { warehouse, documentType: WorkOrder.ENTITY };
      return BigDecimal.isZero(amount)
        ? []
        : [
            {
              purpose: InventoryLedgerLink.purposes.workInProgress,
              facts,
              amount: Money.make(entering, currency),
            },
            {
              purpose: purposeOf(line),
              facts,
              amount: Money.make(BigDecimal.negate(entering), currency),
            },
          ];
    }),
  );

/**
 * Records a journal of each cost of a work order, on the day it was recorded
 * where the company is.
 *
 * It posts as the system principal {@link NAME}, which the host's policies
 * let do `work-order:cost`, `account-mapping:read` and `journal:record`. A
 * purpose with no account fails it (`ledger.account-mapping-missing`): map
 * one, and have the outbox deliver the event again. Give it to the dispatcher
 * beside inventory's `postValuations`, which posts the rest of work in
 * progress.
 *
 * @example
 * ```ts
 * import * as Array from "effect/Array";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as InventoryLedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
 * import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
 * import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   InventoryLedgerLink.postValuations,
 *   LedgerLink.postCosts,
 * ]);
 *
 * // No period closes while one of their events waits.
 * export const waiting = Layer.unwrap(
 *   Effect.map(
 *     Effect.all([InventoryLedgerLink.poster, LedgerLink.poster]),
 *     WaitingPostings.layer,
 *   ),
 * );
 *
 * // `AccountMappings.readiness` says what has no account yet.
 * export const posting = PostingNeeds.layer(
 *   Array.appendAll(InventoryLedgerLink.needs, LedgerLink.needs),
 * );
 * ```
 */
export const postCosts: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | WorkOrders.WorkOrders
    | AccountMappings.AccountMappings
    | JournalRecorder.JournalRecorder
    | Company.CompanyRepository
  >
> = Subscriber.make(
  NAME,
  [WorkOrderEvent.CostRecorded],
  Effect.fnUntraced(function* ({ occurredAt, payload }) {
    const { companyId, workOrderId, costId, warehouseId, number } = payload;
    const { records } = yield* WorkOrders.WorkOrders.use((orders) => orders.cost(workOrderId));
    const parts = Option.match(
      Array.findFirst(records, ({ id }) => id === costId),
      { onNone: () => [], onSome: (record) => partsOf(record, warehouseId) },
    );
    if (!Array.isReadonlyArrayNonEmpty(parts)) return;
    yield* Effect.gen(function* () {
      const { rules } = yield* AccountMappings.AccountMappings.use(({ mapping }) => mapping);
      const lines = yield* Effect.fromResult(JournalLines.make(parts, rules));
      const date = yield* dateAt(yield* Company.get(companyId), occurredAt);
      yield* JournalRecorder.JournalRecorder.use((recorder) =>
        recorder.record({
          key: `manufacturing.cost/${costId}`,
          source: { entityKind: WorkOrder.ENTITY, entityId: workOrderId },
          date,
          description: `Work order ${number}`,
          lines,
        }),
      );
    }).pipe(Tenancy.withCompany(companyId));
  }, Auth.System.provide(NAME)),
);

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on a cost that is still to be posted in it.
 */
export const poster: Effect.Effect<WaitingPostings.Poster, never, Company.CompanyRepository> =
  Effect.map(Effect.service(Company.CompanyRepository), (companies) => ({
    name: NAME,
    events: [postedThatDay(companies, WorkOrderEvent.CostRecorded)],
  }));
