/**
 * The subscriber that has what was configured and sold made. It is in a file
 * of its own so that a host without the sales module, or without inventory,
 * need not load it. Sales and manufacturing know nothing of it.
 *
 * See {@link makeToOrder} for an example.
 *
 * @module
 */

import type * as Configuration from "@thomasfosterau/effect-biz/configurator/Configuration";
import * as ConfiguredOrderEvent from "@thomasfosterau/effect-biz/configurator/ConfiguredOrderEvent";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { asSystem } from "../internal/asSystem.js";
import type { LookUp } from "../LookUp.js";
import { isWanting, needsOf, type Need } from "../sales/internal/needs.js";
import { ConfiguratorStores, type WithoutStores } from "./internal/stores.js";

/** What this link asks of sales, inventory and manufacturing. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "configurator.make-to-order",
  actions: [
    SalesOrders.actions.action("read"),
    Warehouses.actions.action("list"),
    WorkOrders.actions.action("list"),
    WorkOrders.actions.action("create"),
  ],
};

const as = (service: string) => asSystem(lookUp.name, service);

const orderNamed = Schema.decodeUnknownEffect(SalesOrder.SalesOrderId);

/** What is still to be made for a line, and what it was configured as. */
interface Missing extends Need {
  readonly configuration: Configuration.Configuration;
}

/** What is needed that no work order makes yet; one that was cancelled makes nothing. */
const missingOf = (
  { lineId, variantId, quantity }: Need,
  made: ReadonlyArray<WorkOrder.WorkOrder>,
): Quantity.Quantity =>
  new Quantity.Quantity({
    ...fieldsOf(quantity),
    amount: BigDecimal.subtract(
      quantity.amount,
      BigDecimal.sumAll(
        Array.map(
          Array.filter(
            made,
            (each) =>
              each.status !== "cancelled" &&
              each.variantId === variantId &&
              Option.exists(each.origin, (origin) => origin.lineId === lineId),
          ),
          (each) => each.quantity.amount,
        ),
      ),
    ),
  });

const making = Effect.fnUntraced(function* () {
  const { configurations } = yield* ConfiguratorStores;
  const orders = yield* SalesOrders.SalesOrders;
  const warehouses = yield* Warehouses.Warehouses;
  const workOrders = yield* WorkOrders.WorkOrders;
  const recorder = yield* EventRecorder.EventRecorder;

  /** The warehouse the order names, or the company's only one. */
  const warehouseFor = Effect.fnUntraced(function* (order: SalesOrder.SalesOrder) {
    const all = yield* as("Warehouses")(
      everyPage((page) => warehouses.find({ eq: { companyId: order.companyId } }, page)),
    );
    const found = Option.match(order.warehouseId, {
      onNone: () => (all.length === 1 ? Array.head(all) : Option.none()),
      onSome: (id) => Array.findFirst(all, (each) => each.id === id),
    });
    if (Option.isNone(found)) {
      yield* Effect.logWarning("No warehouse of the company's is named by the sales order").pipe(
        Effect.annotateLogs({ orderId: order.id }),
      );
    }

    return found;
  });

  /** The configurations that are on an order and can be made. */
  const configured = (order: SalesOrder.SalesOrder, needs: ReadonlyArray<Need>) => {
    const variantId = Array.dedupe(Array.map(needs, (each) => each.variantId));
    return Array.isReadonlyArrayNonEmpty(variantId)
      ? Effect.map(
          everyPage((page) =>
            configurations.find({ eq: { companyId: order.companyId }, in: { variantId } }, page),
          ),
          Array.filter(({ billOfMaterialsId }) => Option.isSome(billOfMaterialsId)),
        )
      : Effect.succeed<ReadonlyArray<Configuration.Configuration>>([]);
  };

  return {
    /** The order, and what is still to be made for it. */
    missing: Effect.fnUntraced(function* (orderId: SalesOrder.SalesOrderId) {
      const order = yield* as("SalesOrders")(orders.get(orderId));
      const needs = isWanting(order) ? needsOf(order) : [];
      const known = yield* configured(order, needs);
      if (!Array.isReadonlyArrayNonEmpty(known)) return { order, missing: [] };
      const made = yield* as("WorkOrders")(
        everyPage((page) => workOrders.find({ originIds: [orderId] }, page)),
      );
      const missing = Array.flatMap(needs, (need) =>
        Array.map(
          Array.filter(known, ({ variantId }) => variantId === need.variantId),
          (configuration) => ({ ...need, configuration, quantity: missingOf(need, made) }),
        ),
      );

      return {
        order,
        missing: Array.filter(missing, ({ quantity }) => BigDecimal.isPositive(quantity.amount)),
      };
    }),
    /** Plans what is missing of one line. */
    plan: Effect.fnUntraced(function* (
      order: SalesOrder.SalesOrder,
      { lineId, variantId, quantity, requestedOn, configuration }: Missing,
      warehouseId: WorkOrder.CreateInput["warehouseId"],
    ) {
      const { billOfMaterialsId, routingId } = configuration;
      yield* workOrders
        .create({
          variantId,
          quantity,
          warehouseId,
          origin: { kind: "sales-order", id: order.id, lineId },
          ...(Option.isSome(requestedOn) && { dueOn: requestedOn.value }),
          ...(Option.isSome(billOfMaterialsId) && { billOfMaterialsId: billOfMaterialsId.value }),
          ...(Option.isSome(routingId) && { routingId: routingId.value }),
        })
        .pipe(as("WorkOrders"), Tenancy.withCompany(order.companyId));
    }),
    warehouseFor,
    record: recorder.record,
  };
});

/**
 * Plans a work order for each configured product on a sales order once the
 * order is confirmed, by the bill of materials and the routing that its
 * configuration was given. It is due on the day the customer asked for, or
 * starts today when they named none. What the order takes more of after an
 * amendment has a work order of its own.
 *
 * It only plans: staff release the work. An order on hold has nothing made
 * until it is released. What was planned for an order that is then reduced or
 * cancelled stays planned, as the work may have started: staff cancel it. A
 * work order that they cancel is planned again when the sales order is next
 * confirmed or amended, if it still takes as much. An order that names no
 * warehouse has the company's only one; when there are several, nothing is
 * planned until it names one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as ConfiguratorSalesLink from "@thomasfosterau/effect-biz-orm/configurator/SalesLink";
 * import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
 *
 * // Give them to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([
 *   SalesLink.reserveOrders,
 *   ConfiguratorSalesLink.makeToOrder,
 * ]);
 * ```
 */
export const makeToOrder: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutStores<Effect.Services<ReturnType<typeof making>>>>
> = Subscriber.make(
  lookUp.name,
  [
    SalesOrderEvent.Confirmed,
    SalesOrderEvent.Released,
    SalesOrderEvent.Amended,
    ConfiguredOrderEvent.MoreToMake,
  ],
  ({ payload }) =>
    Effect.gen(function* () {
      const { missing: missingFor, warehouseFor, plan, record } = yield* making();
      const orderId = yield* Effect.orDie(orderNamed(payload.orderId));
      const { order, missing } = yield* missingFor(orderId);
      if (!Array.isReadonlyArrayNonEmpty(missing)) return;
      const warehouse = yield* warehouseFor(order);
      if (Option.isNone(warehouse)) return;

      // One in each transaction, as two would take the same number.
      yield* plan(order, missing[0], warehouse.value.id);
      if (missing.length === 1) return;
      // Of the order's own aggregate, so that it is never handled beside a change to the order.
      yield* record(
        ConfiguredOrderEvent.MoreToMake.of({
          aggregate: { kind: SalesOrder.ENTITY, id: orderId, version: order.audit.version },
          payload: { orderId, companyId: order.companyId },
        }),
      );
    }),
).pipe(ConfiguratorStores.provide);
