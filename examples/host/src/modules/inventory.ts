import * as InventoryStorage from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as InventorySubscriber from "@thomasfosterau/effect-biz-orm/inventory/InventorySubscriber";
import * as PurchasingLink from "@thomasfosterau/effect-biz-orm/inventory/PurchasingLink";
import * as SalesLink from "@thomasfosterau/effect-biz-orm/inventory/SalesLink";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as IncomingStockEvent from "@thomasfosterau/effect-biz/inventory/IncomingStockEvent";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as LocationEvent from "@thomasfosterau/effect-biz/inventory/LocationEvent";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as LotEvent from "@thomasfosterau/effect-biz/inventory/LotEvent";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as ReplenishmentEvent from "@thomasfosterau/effect-biz/inventory/ReplenishmentEvent";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as ReservationEvent from "@thomasfosterau/effect-biz/inventory/ReservationEvent";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as SettingsEvent from "@thomasfosterau/effect-biz/inventory/SettingsEvent";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as ShipmentEvent from "@thomasfosterau/effect-biz/inventory/ShipmentEvent";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockAdjustmentEvent from "@thomasfosterau/effect-biz/inventory/StockAdjustmentEvent";
import * as StockEvent from "@thomasfosterau/effect-biz/inventory/StockEvent";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockReceiptEvent from "@thomasfosterau/effect-biz/inventory/StockReceiptEvent";
import * as StockReports from "@thomasfosterau/effect-biz/inventory/StockReports";
import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
import * as StockTransferEvent from "@thomasfosterau/effect-biz/inventory/StockTransferEvent";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as StocktakeEvent from "@thomasfosterau/effect-biz/inventory/StocktakeEvent";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import * as WarehouseEvent from "@thomasfosterau/effect-biz/inventory/WarehouseEvent";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [
  Warehouses.actions,
  Locations.actions,
  InventorySettings.actions,
  Stock.actions,
  Lots.actions,
  Reservations.actions,
  Arrivals.actions,
  Valuations.actions,
  Receipts.actions,
  Transfers.actions,
  Adjustments.actions,
  Stocktakes.actions,
  Shipments.actions,
  ReplenishmentRules.actions,
  StockReports.actions,
];

export const inventory = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [
    InventoryStorage.lookUp,
    SalesLink.lookUp,
    PurchasingLink.lookUp,
    // What posts what stock is worth.
    {
      name: LedgerLink.NAME,
      actions: [
        Stock.actions.action("read"),
        AccountMappings.actions.action("read"),
        Journals.actions.action("record"),
      ],
    },
    // What adds up what stock moved.
    { name: StockReports.NAME, actions: [Stock.actions.action("read")] },
  ],
  trail: Array.flatten([
    IncomingStockEvent.auditTrail,
    LocationEvent.auditTrail,
    LotEvent.auditTrail,
    ReplenishmentEvent.auditTrail,
    ReservationEvent.auditTrail,
    SettingsEvent.auditTrail,
    ShipmentEvent.auditTrail,
    StockAdjustmentEvent.auditTrail,
    StockEvent.auditTrail,
    StockReceiptEvent.auditTrail,
    StockTransferEvent.auditTrail,
    StocktakeEvent.auditTrail,
    ValuationEvent.auditTrail,
    WarehouseEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      InventorySubscriber.applyDecisions,
      InventorySubscriber.evaluateRules,
      SalesLink.reserveOrders,
      SalesLink.recordFulfilment,
      SalesLink.recordDeliveries,
      SalesLink.receiveReturns,
      PurchasingLink.expectOrders,
      PurchasingLink.recordReceipts,
      PurchasingLink.requestPurchases,
      LedgerLink.postValuations,
      StockReports.projectMovements,
    ],
    { concurrency: 1 },
  ),
  numbered: [
    [StockReceipt.documentType, "GR-{#}"],
    [StockTransfer.documentType, "ST-{#}"],
    [StockAdjustment.documentType, "SA-{#}"],
    [Stocktake.documentType, "SC-{#}"],
    [Shipment.documentType, "SH-{#}"],
  ],
  approved: [StockAdjustment.ENTITY, Stocktake.ENTITY],
  accounts: [
    { code: "1200", name: "Stock", kind: "asset", isControl: true },
    { code: "1400", name: "Equipment", kind: "asset", isControl: true, cashFlow: "investing" },
    { code: "2100", name: "Goods received, not billed", kind: "liability", isControl: true },
    { code: "2200", name: "Freight and duty, not billed", kind: "liability", isControl: true },
    { code: "3900", name: "Opening balances", kind: "equity" },
    { code: "5000", name: "Cost of sales", kind: "expense" },
    { code: "5100", name: "Stock adjustments", kind: "expense" },
    { code: "5200", name: "Cost variances", kind: "expense" },
  ],
  // Nothing here sells to a company of its own.
  mapped: [
    [LedgerLink.purposes.stock, "1200"],
    [LedgerLink.purposes.goodsReceived, "2100"],
    [LedgerLink.purposes.landedCost, "2200"],
    [LedgerLink.purposes.costOfGoodsSold, "5000"],
    [LedgerLink.purposes.capitalised, "1400"],
    [LedgerLink.purposes.adjustment, "5100"],
    [LedgerLink.purposes.scrap, "5100"],
    [LedgerLink.purposes.revaluation, "5100"],
    [LedgerLink.purposes.variance, "5200"],
    [LedgerLink.purposes.opening, "3900"],
  ],
});
