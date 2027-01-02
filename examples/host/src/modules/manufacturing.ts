import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
import * as PlanningStorage from "@thomasfosterau/effect-biz-orm/manufacturing/Planning";
import * as PlanningPurchasingLink from "@thomasfosterau/effect-biz-orm/manufacturing/PurchasingLink";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as BillOfMaterialsEvent from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterialsEvent";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as ForecastEvent from "@thomasfosterau/effect-biz/manufacturing/ForecastEvent";
import * as Forecasts from "@thomasfosterau/effect-biz/manufacturing/Forecasts";
import * as WorkOrderLedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
import * as LotSizeEvent from "@thomasfosterau/effect-biz/manufacturing/LotSizeEvent";
import * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningRunEvent from "@thomasfosterau/effect-biz/manufacturing/PlanningRunEvent";
import * as RoutingEvent from "@thomasfosterau/effect-biz/manufacturing/RoutingEvent";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentreEvent from "@thomasfosterau/effect-biz/manufacturing/WorkCentreEvent";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrderEvent from "@thomasfosterau/effect-biz/manufacturing/WorkOrderEvent";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [
  BillsOfMaterials.actions,
  Routings.actions,
  WorkCentres.actions,
  WorkOrders.actions,
  Planning.actions,
  Forecasts.actions,
  LotSizes.actions,
];

export const manufacturing = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [
    Manufacturing.lookUp,
    PlanningStorage.lookUp,
    PlanningPurchasingLink.lookUp,
    // What does for a work order all that it asks of stock.
    {
      name: WorkOrders.NAME,
      actions: [
        Warehouses.actions.action("read"),
        Reservations.actions.action("request"),
        Reservations.actions.action("release"),
        Reservations.actions.action("read"),
        Arrivals.actions.action("read"),
        Stock.actions.action("post"),
        Arrivals.actions.action("expect"),
        Valuations.actions.action("read"),
      ],
    },
    // What posts what work orders cost.
    {
      name: WorkOrderLedgerLink.NAME,
      actions: [
        WorkOrders.actions.action("cost"),
        AccountMappings.actions.action("read"),
        Journals.actions.action("record"),
      ],
    },
  ],
  trail: Array.flatten([
    BillOfMaterialsEvent.auditTrail,
    RoutingEvent.auditTrail,
    WorkCentreEvent.auditTrail,
    WorkOrderEvent.auditTrail,
    PlanningRunEvent.auditTrail,
    ForecastEvent.auditTrail,
    LotSizeEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      WorkOrderLedgerLink.postCosts,
      // A plan that is applied has the last word on what it is to buy.
      PlanningPurchasingLink.requestPurchases,
    ],
    { concurrency: 1 },
  ),
  numbered: [[WorkOrder.documentType, "WO-{#}"]],
  accounts: [
    { code: "1210", name: "Work in progress", kind: "asset", isControl: true },
    { code: "5300", name: "Work done on orders", kind: "expense" },
  ],
  mapped: [
    [LedgerLink.purposes.workInProgress, "1210"],
    [WorkOrderLedgerLink.purposes.labour, "5300"],
    [WorkOrderLedgerLink.purposes.machine, "5300"],
    [WorkOrderLedgerLink.purposes.overhead, "5300"],
    [WorkOrderLedgerLink.purposes.consumables, "5300"],
    [WorkOrderLedgerLink.purposes.variance, "5200"],
  ],
});
