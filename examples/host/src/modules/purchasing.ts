import * as DropshipSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/DropshipSubscriber";
import * as PurchasingStorage from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as PurchasingSubscriber from "@thomasfosterau/effect-biz-orm/purchasing/PurchasingSubscriber";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseRequisitionEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionEvent";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as PurchaseReturnEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseReturnEvent";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
import * as RequestForQuotationEvent from "@thomasfosterau/effect-biz/purchasing/RequestForQuotationEvent";
import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
import * as SuggestionEvent from "@thomasfosterau/effect-biz/purchasing/SuggestionEvent";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [
  PurchaseRequisitions.actions,
  RequestsForQuotation.actions,
  PurchaseOrders.actions,
  PurchaseReturns.actions,
  Receiving.actions,
  Replenishment.actions,
];

export const purchasing = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [PurchasingStorage.lookUp, PurchasingSubscriber.lastPrices],
  trail: Array.flatten([
    PurchaseOrderEvent.auditTrail,
    PurchaseRequisitionEvent.auditTrail,
    PurchaseReturnEvent.auditTrail,
    RequestForQuotationEvent.auditTrail,
    SuggestionEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      PurchasingSubscriber.repointMerged,
      PurchasingSubscriber.applyDecisions,
      PurchasingSubscriber.recordLastPrices,
      DropshipSubscriber.requestDropships,
      DropshipSubscriber.shipDropships,
    ],
    { concurrency: 1 },
  ),
  numbered: [
    [PurchaseRequisition.documentType, "PR-{#}"],
    [RequestForQuotation.documentType, "RFQ-{#}"],
    [PurchaseOrder.documentType, "PO-{#}"],
    [PurchaseReturn.documentType, "RTS-{#}"],
  ],
  approved: [PurchaseRequisition.ENTITY, PurchaseOrder.ENTITY],
});
