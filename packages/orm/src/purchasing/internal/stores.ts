/** The repositories of purchasing: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Timelines from "../../internal/timelines.js";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

const numbered = { companyId: "id", number: "text", status: "text", currency: "text" } as const;

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { sql, among, inside, insideAny, listed } = yield* conditions;
  const requisitions = yield* Repository.make({
    table: tables.requisitions,
    entity: Entity.make(PurchaseRequisition.ENTITY, PurchaseRequisition.PurchaseRequisition),
    filterable: { ...numbered, source: "text" },
    searchable: ["number"],
  });
  const requests = yield* Repository.make({
    table: tables.requests,
    entity: Entity.make(RequestForQuotation.ENTITY, RequestForQuotation.RequestForQuotation),
    filterable: numbered,
    searchable: ["number"],
  });
  const orders = yield* Repository.make({
    table: tables.orders,
    entity: Entity.make(PurchaseOrder.ENTITY, PurchaseOrder.PurchaseOrder),
    filterable: { ...numbered, supplierId: "id", orderedOn: "text", hasUnbilled: "boolean" },
    searchable: ["number"],
  });
  const returns = yield* Repository.make({
    table: tables.returns,
    entity: Entity.make(PurchaseReturn.ENTITY, PurchaseReturn.PurchaseReturn),
    filterable: {
      companyId: "id",
      number: "text",
      orderId: "id",
      supplierId: "id",
      status: "text",
    },
    searchable: ["number"],
  });
  const suggestions = yield* Repository.make({
    table: tables.suggestions,
    entity: Entity.make(Suggestion.ENTITY, Suggestion.Suggestion),
    filterable: {
      companyId: "id",
      source: "text",
      run: "text",
      variantId: "id",
      warehouseId: "text",
      status: "text",
    },
  });

  return {
    requisitions: {
      ...requisitions,
      find: (query: PurchaseRequisition.PurchaseRequisitionQuery, request: Page.Request = {}) =>
        requisitions.findWhere(query, request, [
          ...when(given(query.requesterIds), (ids) => inside("requester", ["id"], ids)),
          ...when(
            given(query.partyIds),
            (ids) =>
              sql`(${sql.or([
                among("requested_for_id", ids),
                inside("deliver_to", ["partyId"], ids),
                insideAny("lines", [["supplierId"], ["deliverTo", "partyId"]], ids),
              ])})`,
          ),
        ]),
    },
    requests: {
      ...requests,
      latest: yield* Timelines.latest(
        tables.requests,
        requests,
        RequestForQuotation.RequestForQuotationId,
        (ids) => listed("supplier_ids", ids),
      ),
      find: (query: RequestForQuotation.RequestForQuotationQuery, request: Page.Request = {}) =>
        requests.findWhere(
          query,
          request,
          when(given(query.supplierIds), (ids) => listed("supplier_ids", ids)),
        ),
    },
    orders: {
      ...orders,
      latest: yield* Timelines.latest(tables.orders, orders, PurchaseOrder.PurchaseOrderId, (ids) =>
        among("supplier_id", ids),
      ),
      find: (query: PurchaseOrder.PurchaseOrderQuery, request: Page.Request = {}) =>
        orders.findWhere(query, request, [
          ...when(given(query.requisitionIds), (ids) =>
            insideAny("lines", [["requisition", "requisitionId"]], ids),
          ),
          ...when(given(query.salesOrderIds), (ids) =>
            insideAny("lines", [["sales", "orderId"]], ids),
          ),
          ...when(given(query.customerIds), (ids) => inside("deliver_to", ["partyId"], ids)),
        ]),
    },
    returns,
    suggestions: {
      ...suggestions,
      find: (query: Suggestion.SuggestionQuery, request: Page.Request = {}) =>
        suggestions.findWhere(
          query,
          request,
          when(given(query.supplierIds), (ids) => among("supplier_id", ids)),
        ),
    },
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of purchasing over the host's database, by what they keep. */
export class PurchasingStores extends Context.Service<PurchasingStores, Repositories>()(
  "@effect-biz/orm/purchasing/internal/stores/PurchasingStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(PurchasingStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(PurchasingStores, make());

  /** One of them. */
  static readonly from = <K extends keyof Repositories>(
    key: K,
  ): Effect.Effect<Repositories[K], never, PurchasingStores> =>
    Effect.map(Effect.service(PurchasingStores), (stores) => stores[key]);
}

/** What the host gives once an effect that asks for `R` has the stores. */
export type WithoutPurchasing<R> =
  | Exclude<R, PurchasingStores>
  | Layer.Services<typeof PurchasingStores.layer>;
