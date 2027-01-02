import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Adjustments from "../../src/inventory/Adjustments.ts";
import * as Arrivals from "../../src/inventory/Arrivals.ts";
import * as InventorySettings from "../../src/inventory/InventorySettings.ts";
import * as Locations from "../../src/inventory/Locations.ts";
import * as Lots from "../../src/inventory/Lots.ts";
import * as PackingSlipDocuments from "../../src/inventory/PackingSlipDocuments.ts";
import * as Receipts from "../../src/inventory/Receipts.ts";
import * as ReplenishmentRules from "../../src/inventory/ReplenishmentRules.ts";
import * as Reservations from "../../src/inventory/Reservations.ts";
import * as Shipments from "../../src/inventory/Shipments.ts";
import * as Stock from "../../src/inventory/Stock.ts";
import * as StockReports from "../../src/inventory/StockReports.ts";
import * as Stocktakes from "../../src/inventory/Stocktakes.ts";
import * as Transfers from "../../src/inventory/Transfers.ts";
import * as Valuations from "../../src/inventory/Valuations.ts";
import * as Warehouses from "../../src/inventory/Warehouses.ts";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";

const catalogues = [
  Adjustments.actions,
  Arrivals.actions,
  InventorySettings.actions,
  Locations.actions,
  Lots.actions,
  Receipts.actions,
  ReplenishmentRules.actions,
  Reservations.actions,
  Shipments.actions,
  Stock.actions,
  StockReports.actions,
  Stocktakes.actions,
  Transfers.actions,
  Valuations.actions,
  Warehouses.actions,
];

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues }),
  }),
);

/** What prints a shipment reads it first, so that nobody prints what they may not read. */
const documents = Layer.effect(
  PackingSlipDocuments.PackingSlipDocuments,
  Effect.gen(function* () {
    const shipments = yield* Shipments.Shipments;
    const standIn = yield* implementationOf<PackingSlipDocuments.Service>("PackingSlipDocuments");

    return { get: (id, options) => Effect.andThen(shipments.get(id), standIn.get(id, options)) };
  }),
);

const provided = Layer.mergeAll(
  Layer.effect(
    Adjustments.Adjustments,
    Effect.flatMap(implementationOf<Adjustments.Implementation>("Adjustments"), Adjustments.make),
  ),
  Layer.effect(
    Arrivals.Arrivals,
    Effect.flatMap(implementationOf<Arrivals.Implementation>("Arrivals"), Arrivals.make),
  ),
  Layer.effect(
    InventorySettings.InventorySettings,
    Effect.flatMap(
      implementationOf<InventorySettings.Implementation>("InventorySettings", ["get"]),
      InventorySettings.make,
    ),
  ),
  Layer.effect(
    Locations.Locations,
    Effect.flatMap(implementationOf<Locations.Implementation>("Locations"), Locations.make),
  ),
  Layer.effect(Lots.Lots, Effect.flatMap(implementationOf<Lots.Implementation>("Lots"), Lots.make)),
  Layer.effect(
    Receipts.Receipts,
    Effect.flatMap(implementationOf<Receipts.Implementation>("Receipts"), Receipts.make),
  ),
  Layer.effect(
    ReplenishmentRules.ReplenishmentRules,
    Effect.flatMap(
      implementationOf<ReplenishmentRules.Implementation>("ReplenishmentRules"),
      ReplenishmentRules.make,
    ),
  ),
  Layer.effect(
    Reservations.Reservations,
    Effect.flatMap(
      implementationOf<Reservations.Implementation>("Reservations"),
      Reservations.make,
    ),
  ),
  Layer.effect(
    Shipments.Shipments,
    Effect.flatMap(implementationOf<Shipments.Implementation>("Shipments"), Shipments.make),
  ),
  Layer.effect(
    Stock.Stock,
    Effect.flatMap(implementationOf<Stock.Implementation>("Stock"), Stock.make),
  ),
  StockReports.layer.pipe(
    Layer.provide(
      Layer.effect(
        StockReports.StockReportStore,
        Effect.map(
          implementationOf<StockReports.StockReportStore["Service"]["movements"]>("Movements"),
          (movements) => ({ movements }),
        ),
      ),
    ),
  ),
  Layer.effect(
    Stocktakes.Stocktakes,
    Effect.flatMap(implementationOf<Stocktakes.Implementation>("Stocktakes"), Stocktakes.make),
  ),
  Layer.effect(
    Transfers.Transfers,
    Effect.flatMap(implementationOf<Transfers.Implementation>("Transfers"), Transfers.make),
  ),
  Layer.effect(
    Valuations.Valuations,
    Effect.flatMap(implementationOf<Valuations.Implementation>("Valuations"), Valuations.make),
  ),
  Layer.effect(
    Warehouses.Warehouses,
    Effect.flatMap(implementationOf<Warehouses.Implementation>("Warehouses"), Warehouses.make),
  ),
);

const services = documents.pipe(
  Layer.provideMerge(provided),
  Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)),
);

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("inventory over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "inventory.arrival.expect": "Arrivals.expect",
          "inventory.arrival.list": "Arrivals.find",
          "inventory.lot.get": "Lots.get",
          "inventory.lot.list": "Lots.find",
          "inventory.lot.register": "Lots.register",
          "inventory.lot.trace": "Lots.trace",
          "inventory.lot.update": "Lots.update",
          "inventory.reservation.allocate": "Reservations.allocate",
          "inventory.reservation.get": "Reservations.get",
          "inventory.reservation.list": "Reservations.find",
          "inventory.reservation.release": "Reservations.release",
          "inventory.reservation.request": "Reservations.request",
          "inventory.stock.as-of": "Stock.asOf",
          "inventory.stock.availability": "Stock.availability",
          "inventory.stock.levels": "Stock.levels",
          "inventory.stock.moves": "Stock.moves",
          "inventory.stock.open": "Stock.open",
          "inventory.stock.post": "Stock.post",
          "inventory.stock.reverse": "Stock.reverse",
          "packing-slips.shipment.packing-slip": "Shipments.get, PackingSlipDocuments.get",
          "replenishment.rule.archive": "ReplenishmentRules.archive",
          "replenishment.rule.create": "ReplenishmentRules.create",
          "replenishment.rule.evaluate": "ReplenishmentRules.evaluate",
          "replenishment.rule.get": "ReplenishmentRules.get",
          "replenishment.rule.list": "ReplenishmentRules.find",
          "replenishment.rule.restore": "ReplenishmentRules.restore",
          "replenishment.rule.update": "ReplenishmentRules.update",
          "shipments.shipment.book": "Shipments.book",
          "shipments.shipment.cancel": "Shipments.cancel",
          "shipments.shipment.create": "Shipments.create",
          "shipments.shipment.deliver": "Shipments.deliver",
          "shipments.shipment.delivery-note": "Shipments.deliveryNote",
          "shipments.shipment.get": "Shipments.get",
          "shipments.shipment.list": "Shipments.find",
          "shipments.shipment.pack": "Shipments.pack",
          "shipments.shipment.pick": "Shipments.pick",
          "shipments.shipment.pick-list": "Shipments.pickList",
          "shipments.shipment.quote": "Shipments.quote",
          "shipments.shipment.ship": "Shipments.ship",
          "shipments.shipment.start": "Shipments.start",
          "shipments.shipment.track": "Shipments.track",
          "shipments.shipment.update": "Shipments.update",
          "stock-documents.adjustment.cancel": "Adjustments.cancel",
          "stock-documents.adjustment.create": "Adjustments.create",
          "stock-documents.adjustment.get": "Adjustments.get",
          "stock-documents.adjustment.list": "Adjustments.find",
          "stock-documents.adjustment.submit": "Adjustments.submit",
          "stock-documents.adjustment.update": "Adjustments.update",
          "stock-documents.receipt.cancel": "Receipts.cancel",
          "stock-documents.receipt.create": "Receipts.create",
          "stock-documents.receipt.get": "Receipts.get",
          "stock-documents.receipt.inspect": "Receipts.inspect",
          "stock-documents.receipt.list": "Receipts.find",
          "stock-documents.receipt.post": "Receipts.post",
          "stock-documents.receipt.put-away": "Receipts.putAway",
          "stock-documents.receipt.update": "Receipts.update",
          "stock-documents.stocktake.cancel": "Stocktakes.cancel",
          "stock-documents.stocktake.count": "Stocktakes.count",
          "stock-documents.stocktake.get": "Stocktakes.get",
          "stock-documents.stocktake.list": "Stocktakes.find",
          "stock-documents.stocktake.open": "Stocktakes.open",
          "stock-documents.stocktake.open-due": "Stocktakes.openDue",
          "stock-documents.stocktake.submit": "Stocktakes.submit",
          "stock-documents.transfer.cancel": "Transfers.cancel",
          "stock-documents.transfer.close": "Transfers.close",
          "stock-documents.transfer.confirm": "Transfers.confirm",
          "stock-documents.transfer.create": "Transfers.create",
          "stock-documents.transfer.get": "Transfers.get",
          "stock-documents.transfer.list": "Transfers.find",
          "stock-documents.transfer.receive": "Transfers.receive",
          "stock-documents.transfer.ship": "Transfers.ship",
          "stock-documents.transfer.update": "Transfers.update",
          "stock-reports.movements.query": "Movements.rows",
          "stock-valuation.valuation.costs": "Valuations.costs",
          "stock-valuation.valuation.entries": "Valuations.entries",
          "stock-valuation.valuation.land": "Valuations.land",
          "stock-valuation.valuation.report": "Valuations.report",
          "stock-valuation.valuation.revalue": "Valuations.revalue",
          "stock-valuation.valuation.set-standard": "Valuations.setStandard",
          "warehouses.location.archive": "Locations.archive",
          "warehouses.location.create": "Locations.create",
          "warehouses.location.get": "Locations.get",
          "warehouses.location.list": "Locations.find",
          "warehouses.location.move": "Locations.move",
          "warehouses.location.restore": "Locations.restore",
          "warehouses.location.update": "Locations.update",
          "warehouses.settings.configure": "InventorySettings.configure",
          "warehouses.settings.get": "InventorySettings.get",
          "warehouses.warehouse.archive": "Warehouses.archive",
          "warehouses.warehouse.create": "Warehouses.create",
          "warehouses.warehouse.get": "Warehouses.get",
          "warehouses.warehouse.list": "Warehouses.find",
          "warehouses.warehouse.restore": "Warehouses.restore",
          "warehouses.warehouse.update": "Warehouses.update",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );
});
