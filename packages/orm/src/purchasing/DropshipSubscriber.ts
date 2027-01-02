/**
 * The subscribers between purchasing and sales, for what a supplier ships
 * straight to a customer. They are in a file of their own so that a host
 * without the sales module need not load it.
 *
 * {@link requestDropships} drafts a requisition when a sales order asks for
 * it, and {@link shipDropships} tells the sales order what was shipped. A
 * change to the sales order after that is for staff to take to the supplier.
 *
 * @module
 */

import * as Asking from "./internal/asking.js";
import { CatalogueStores } from "../catalogue/internal/stores.js";
import { PartyStores } from "../party/internal/stores.js";
import { PurchasingStores, type WithoutPurchasing } from "./internal/stores.js";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesSubscriber from "../sales/SalesSubscriber.js";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * Drafts a requisition for the lines of a sales order that a supplier is to
 * ship (`sales.order.dropship-requested`), in the name of whoever released the
 * order. The goods go to the order's recipient, and the supplier is the one
 * with the best offer.
 */
export const requestDropships: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    WithoutPurchasing<Effect.Services<typeof Asking.makeAsking>> | Company.CompanyRepository
  >
> = Subscriber.make(
  "purchasing.request-dropships",
  [SalesOrderEvent.DropshipRequested],
  ({ actor, payload: { orderId, companyId, shipToId, requestedOn, lines } }) =>
    Effect.gen(function* () {
      const asking = yield* Asking.makeAsking;
      const companies = yield* Company.CompanyRepository;
      const company = yield* companies.get(companyId);
      const id = yield* asking.drafting.generate(PurchaseRequisition.PurchaseRequisitionId);
      yield* asking
        .open(company, id, actor, {
          source: "dropship",
          deliverTo: { _tag: "Customer", partyId: shipToId },
          ...(Option.isSome(requestedOn) && { neededBy: requestedOn.value }),
          lines: Array.flatMap(lines, ({ lineId, parts }) =>
            Array.flatMap(parts, ({ variantId, quantity }) =>
              Array.map(Option.toArray(variantId), (variant) => ({
                variantId: variant,
                quantity,
                sales: { orderId, lineId },
              })),
            ),
          ),
        })
        .pipe(Tenancy.withCompany(companyId));
    }),
).pipe(PurchasingStores.provide, CatalogueStores.provide, PartyStores.provide);

/**
 * Says on the sales order what a supplier shipped of it
 * (`purchasing.order.shipped`).
 */
export const shipDropships: ReturnType<typeof SalesSubscriber.recordFulfilment> =
  SalesSubscriber.recordFulfilment(
    "purchasing.ship-dropships",
    [PurchaseOrderEvent.Shipped],
    ({ payload: { lines } }) =>
      Array.flatMap(lines, ({ sales, variantId, quantity }) =>
        Array.map(Option.toArray(sales), ({ orderId, lineId }) => ({
          orderId,
          movements: [
            {
              kind: "shipped" as const,
              lineId,
              ...(Option.isSome(variantId) && { variantId: variantId.value }),
              quantity: quantity.amount,
            },
          ],
        })),
      ),
  );
