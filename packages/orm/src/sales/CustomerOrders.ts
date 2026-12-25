/**
 * What other modules ask of a customer's orders.
 *
 * See {@link layerLastOrders} for an example.
 *
 * @module
 */

import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import { SalesStores, type WithoutSales } from "./internal/stores.js";

/** The orders that were placed and still stand. */
const placed = Array.filter(
  SalesOrder.Status.literals,
  (status) => status !== "draft" && status !== "cancelled",
);

/**
 * When customers last ordered: when the latest of their orders that was not
 * cancelled was confirmed, archived since or not. An order is its customer's,
 * not its contact's or payer's.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as CustomerOrders from "@thomasfosterau/effect-biz-orm/sales/CustomerOrders";
 *
 * // Give it to `Crm.layer`, for its segments, over the same database.
 * console.log(Layer.isLayer(CustomerOrders.layerLastOrders)); // true
 * ```
 */
export const layerLastOrders: Layer.Layer<
  LastOrders.LastOrders,
  never,
  WithoutSales<never>
> = Layer.effect(
  LastOrders.LastOrders,
  Effect.map(SalesStores.from("orders"), (orders) => ({
    lastOrderedAt: Effect.fn("CustomerOrders.lastOrderedAt")(function* (partyIds) {
      if (!Array.isReadonlyArrayNonEmpty(partyIds)) return HashMap.empty();
      const found = yield* everyPage((page) =>
        orders.find({ in: { customerId: partyIds, status: placed }, archived: "include" }, page),
      ).pipe(Effect.catchTag("ValidationError", Effect.die));

      return Array.reduce(
        Array.flatMap(found, ({ customerId, confirmed }) =>
          Option.toArray(Option.map(confirmed, ({ at }) => ({ customerId, at }))),
        ),
        HashMap.empty<(typeof found)[number]["customerId"], DateTime.Utc>(),
        (latest, { customerId, at }) =>
          HashMap.modifyAt(latest, customerId, (last) =>
            Option.some(Option.match(last, { onNone: () => at, onSome: DateTime.max(at) })),
          ),
      );
    }),
  })),
).pipe(Layer.provide(SalesStores.layer));
