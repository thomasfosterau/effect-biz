/**
 * What other modules ask of a customer's orders.
 *
 * See {@link layerLastOrders} for an example.
 *
 * @module
 */

import * as LastOrders from "../party/LastOrders.js";
import { everyPage } from "../internal/service.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SalesOrder from "./SalesOrder.js";
import * as SalesOrderRepository from "./SalesOrderRepository.js";

/** The orders that were placed and still stand. */
const placed = Array.filter(
  SalesOrder.Status.literals,
  (status) => status !== "draft" && status !== "cancelled",
);

/**
 * When customers last ordered: when the latest of their orders that was not
 * cancelled was confirmed, archived since or not. An order is its customer's, not its contact's or
 * payer's.
 *
 * @example
 * ```ts
 * import { Effect, HashMap, Layer } from "effect";
 * import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as CustomerOrders from "@thomasfosterau/effect-biz/sales/CustomerOrders";
 * import * as SalesOrderRepository from "@thomasfosterau/effect-biz/sales/SalesOrderRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * // Give it to the CRM module's `Segments.layer`.
 * const layer = CustomerOrders.layerLastOrders.pipe(
 *   Layer.provide(SalesOrderRepository.layerMemory),
 * );
 *
 * const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");
 * const program = LastOrders.LastOrders.use((orders) => orders.lastOrderedAt([acme]));
 * const found = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * console.log(HashMap.size(found)); // 0
 * ```
 */
export const layerLastOrders: Layer.Layer<
  LastOrders.LastOrders,
  never,
  SalesOrderRepository.SalesOrderRepository
> = Layer.effect(
  LastOrders.LastOrders,
  Effect.map(Effect.service(SalesOrderRepository.SalesOrderRepository), (orders) => ({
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
);
