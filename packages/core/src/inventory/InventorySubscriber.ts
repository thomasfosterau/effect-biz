/**
 * The subscribers of the inventory module, for the host's `Dispatcher`: what
 * approvers decided about corrections of stock, and whether warehouses have
 * enough after each change.
 *
 * See {@link evaluateRules} for an example.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import type * as Product from "../catalogue/Product.js";
import * as Subscriber from "../Subscriber.js";
import type * as Tenancy from "../Tenancy.js";
import * as ApprovalEvent from "../workflow/ApprovalEvent.js";
import * as IncomingStockEvent from "./IncomingStockEvent.js";
import { correcting } from "./internal/correcting.js";
import { replenishing } from "./internal/replenishing.js";
import type * as Location from "./Location.js";
import * as ReplenishmentEvent from "./ReplenishmentEvent.js";
import * as ReservationEvent from "./ReservationEvent.js";
import * as StockAdjustment from "./StockAdjustment.js";
import * as StockEvent from "./StockEvent.js";
import * as StockRecord from "./StockRecord.js";
import * as Stocktake from "./Stocktake.js";

const outcomes = {
  "approval.approved": "approved",
  "approval.rejected": "rejected",
  "approval.withdrawn": "withdrawn",
} as const;

/**
 * Takes the decision on an approval request to the adjustment or the
 * stocktake that waits for it: approved, its corrections are posted. A
 * decision on a request that nothing waits for any more changes nothing.
 */
export const applyDecisions: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Effect.Services<typeof correcting>>
> = Subscriber.make(
  "inventory.apply-decisions",
  [ApprovalEvent.Approved, ApprovalEvent.Rejected, ApprovalEvent.Withdrawn],
  ({ type, payload: { requestId, document } }) =>
    Effect.gen(function* () {
      const { adjusting, counting, settleAdjustment, settleStocktake } = yield* correcting;
      const verdict = { requestId, outcome: outcomes[type] };
      const which = { version: undefined, command: "decide" };
      yield* Match.value(document.entityKind).pipe(
        Match.when(StockAdjustment.ENTITY, () =>
          adjusting.change(
            { ...which, id: StockAdjustment.AdjustmentId.make(document.entityId) },
            StockAdjustment.Status.literals,
            (book, each) => settleAdjustment(book, each, verdict),
            { isForced: true },
          ),
        ),
        Match.when(Stocktake.ENTITY, () =>
          counting.change(
            { ...which, id: Stocktake.StocktakeId.make(document.entityId) },
            Stocktake.Status.literals,
            (book, each) => settleStocktake(book, each, verdict),
            { isForced: true },
          ),
        ),
        Match.orElse(() => Effect.void),
      );
    }),
);

interface Where {
  readonly warehouseId: Location.WarehouseId;
  readonly variantId: Product.VariantId;
}

/** Looks whether some warehouses have enough of what changed there. */
const look = (companyId: Tenancy.CompanyId, changed: ReadonlyArray<Where>) =>
  Effect.gen(function* () {
    if (!Arr.isReadonlyArrayNonEmpty(changed)) return;
    const { evaluate } = yield* replenishing;
    yield* evaluate({
      companyId,
      warehouseIds: Arr.dedupe(Arr.map(changed, ({ warehouseId }) => warehouseId)),
      variantIds: Arr.dedupe(Arr.map(changed, ({ variantId }) => variantId)),
    });
  });

/**
 * Looks whether a warehouse has enough of something each time what it has,
 * expects or owes of it changes, or the rule for it does.
 *
 * @example
 * ```ts
 * import * as InventorySubscriber from "@thomasfosterau/effect-biz/inventory/InventorySubscriber";
 * import * as Effect from "effect/Effect";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   InventorySubscriber.applyDecisions,
 *   InventorySubscriber.evaluateRules,
 * ]);
 * ```
 */
export const evaluateRules: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Effect.Services<typeof replenishing>>
> = Subscriber.make(
  "inventory.evaluate-rules",
  [
    StockEvent.Posted,
    ReservationEvent.Changed,
    IncomingStockEvent.Changed,
    ReplenishmentEvent.Created,
    ReplenishmentEvent.Updated,
    ReplenishmentEvent.Restored,
  ],
  (event) =>
    Match.value(event).pipe(
      Match.when({ type: "inventory.move.posted" }, ({ payload: { companyId, moves } }) =>
        look(
          companyId,
          Arr.flatMap(moves, ({ from, to, variantId }) =>
            Arr.map(Arr.filter([from, to], StockRecord.isLocation), ({ warehouseId }) => ({
              warehouseId,
              variantId,
            })),
          ),
        ),
      ),
      Match.orElse(({ payload }) => look(payload.companyId, [payload])),
    ),
);
