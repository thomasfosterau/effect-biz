/** The tables of inventory, declared once. */

import * as Address from "@thomasfosterau/effect-biz/Address";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
import * as ReplenishmentRule from "@thomasfosterau/effect-biz/inventory/ReplenishmentRule";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as StockCost from "@thomasfosterau/effect-biz/inventory/StockCost";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
import * as ValuationEntry from "@thomasfosterau/effect-biz/inventory/ValuationEntry";
import * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import { isNotNull, isNull, sql } from "@thomasfosterau/effect-orm/Expr";
import { lower } from "@thomasfosterau/effect-orm/Functions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

/** What every row is of. */
const ofCompany = (declare: Tables.Declare) => ({ companyId: declare.id(Tenancy.CompanyId) });

/** What every document says first. */
const numbered = (declare: Tables.Declare) => ({
  ...ofCompany(declare),
  number: declare.text(NumberSequence.DocumentNumber).named("document_number"),
});

/** What every document of one warehouse says first. */
const filed = (declare: Tables.Declare) => ({
  ...numbered(declare),
  warehouseId: declare.id(Location.WarehouseId),
  postingId: declare.id(StockMove.PostingId).nullable(),
});

const mark = (declare: Tables.Declare) => declare.json(StockRecord.Mark).nullable();

const day = (declare: Tables.Declare) => declare.text(CalendarDate.CalendarDate).nullable();

/** What adjustments and stocktakes have alike. */
const corrected = (declare: Tables.Declare) => ({
  value: declare.json(Money.Money).named("total_value").nullable(),
  submission: declare.json(StockRecord.Submission).nullable(),
});

const declarePlaces = (declare: Tables.Declare) => {
  const warehouses = declare.entity("inventory_warehouses", Location.WarehouseId, {
    ...ofCompany(declare),
    code: declare.text(Warehouse.Code),
    name: declare.text(Warehouse.Warehouse.fields.name),
    address: declare.json(Address.Address).nullable(),
    timeZone: declare.text(Warehouse.Warehouse.fields.timeZone),
    defaults: declare.json(Warehouse.Defaults),
  });
  const locations = declare.entity("inventory_locations", Location.LocationId, {
    ...ofCompany(declare),
    warehouseId: declare.id(Location.WarehouseId),
    parentId: declare.id(Location.LocationId).nullable(),
    code: declare.text(Location.Code),
    name: declare.text(Schema.String).nullable(),
    kind: declare.text(Location.Kind),
    isPickable: declare.boolean(),
    isStorable: declare.boolean(),
    capacity: declare.json(Location.Capacity).nullable(),
  });
  const settings = declare.entity("inventory_settings", Settings.SettingsId, {
    ...ofCompany(declare),
    negativeStock: declare.text(Settings.Rule),
    expiredStock: declare.text(Settings.Rule),
    valuation: declare.json(Settings.Valuation).nullable(),
    approveAbove: declare.json(Money.Money).nullable(),
    revaluations: declare.json(Settings.Settings.fields.revaluations),
  });
  return {
    warehouses,
    locations,
    settings,
    indexes: [
      ...declare.findIndexes(warehouses, {}),
      declare.index(
        warehouses,
        "code_key",
        [warehouses.tenantId, warehouses.companyId, lower(warehouses.code)],
        { unique: true },
      ),
      ...declare.findIndexes(locations, { warehouseId: "id" }),
      declare.index(locations, "parent_id_idx", [locations.tenantId, locations.parentId], {
        where: isNotNull(locations.parentId),
      }),
      declare.index(
        locations,
        "code_key",
        [locations.tenantId, locations.warehouseId, lower(locations.code)],
        { unique: true },
      ),
      ...declare.findIndexes(settings, {}),
      declare.index(settings, "company_key", [settings.tenantId, settings.companyId], {
        unique: true,
      }),
    ],
  };
};

/** The columns of moves in the first version, which never change. */
const moveColumns = (declare: Tables.Declare) => ({
  ...ofCompany(declare),
  postingId: declare.id(StockMove.PostingId),
  kind: declare.text(StockMove.Kind),
  variantId: declare.id(Product.VariantId),
  lotId: declare.id(Lot.LotId).nullable(),
  quantity: declare.json(StockRecord.PositiveQuantity),
  entered: declare.json(StockRecord.PositiveQuantity),
  from: declare.json(StockRecord.Place).named("from_place"),
  to: declare.json(StockRecord.Place).named("to_place"),
  source: declare.json(StockRecord.Source).nullable(),
  reason: declare.text(StockRecord.ReasonCode).nullable(),
  reversesId: declare.id(StockMove.MoveId).nullable(),
  postedAt: declare.timestamp(),
});

const declareStock = (declare: Tables.Declare) => {
  const lots = declare.entity("inventory_lots", Lot.LotId, {
    ...ofCompany(declare),
    variantId: declare.id(Product.VariantId),
    kind: declare.text(Lot.Kind),
    code: declare.text(Lot.LotCode),
    manufacturedOn: day(declare),
    expiresOn: day(declare),
    supplierReference: declare.text(StockRecord.Text).nullable(),
    whereabouts: declare.json(Lot.Whereabouts).nullable(),
  });
  const moves = declare.entity("inventory_moves", StockMove.MoveId, moveColumns(declare));
  const levels = declare.entity("inventory_levels", StockLevel.LevelId, {
    ...ofCompany(declare),
    warehouseId: declare.id(Location.WarehouseId),
    locationId: declare.id(Location.LocationId),
    variantId: declare.id(Product.VariantId),
    lotId: declare.id(Lot.LotId).nullable(),
    unit: declare.text(Quantity.UnitCode),
    onHand: declare.decimal(),
    reserved: declare.decimal(),
    isEmpty: declare.boolean(),
    countedAt: declare.timestamp().nullable(),
  });
  const levelKey = [levels.tenantId, levels.companyId, levels.variantId, levels.locationId];
  return {
    lots,
    moves,
    levels,
    indexes: [
      ...declare.findIndexes(lots, { code: "text" }),
      declare.index(lots, "expires_on_idx", [lots.tenantId, lots.expiresOn], {
        where: isNotNull(lots.expiresOn),
      }),
      declare.index(lots, "code_key", [lots.tenantId, lots.companyId, lots.variantId, lots.code], {
        unique: true,
      }),
      ...declare.findIndexes(moves, { postingId: "id", variantId: "id" }),
      declare.index(moves, "lot_id_idx", [moves.tenantId, moves.lotId], {
        where: isNotNull(moves.lotId),
      }),
      declare.index(moves, "reverses_id_key", [moves.tenantId, moves.reversesId], {
        unique: true,
        where: isNotNull(moves.reversesId),
      }),
      ...declare.findIndexes(levels, { locationId: "id" }),
      declare.index(levels, "lot_id_idx", [levels.tenantId, levels.lotId], {
        where: isNotNull(levels.lotId),
      }),
      // What is there is a small part of all that ever was.
      declare.index(levels, "held_idx", [levels.tenantId, levels.variantId, levels.warehouseId], {
        where: sql`NOT ${levels.isEmpty}`.as(Schema.Boolean),
      }),
      // One level of each variant and lot in a location: two at once are a conflict.
      declare.index(levels, "key", levelKey, { unique: true, where: isNull(levels.lotId) }),
      declare.index(levels, "lot_key", [...levelKey, levels.lotId], {
        unique: true,
        where: isNotNull(levels.lotId),
      }),
    ],
  };
};

/** The columns of reservations in the first version, which never change. */
const reservationColumns = (declare: Tables.Declare) => ({
  ...ofCompany(declare),
  warehouseId: declare.id(Location.WarehouseId),
  variantId: declare.id(Product.VariantId),
  demand: declare.text(Reservation.Demand),
  documentId: declare.text(StockRecord.Text),
  lineId: declare.text(StockRecord.Text),
  lotId: declare.id(Lot.LotId).nullable(),
  locationId: declare.id(Location.LocationId).nullable(),
  requestedOn: day(declare),
  priority: declare.integer(Schema.Int),
  recipient: declare.json(Reservation.Recipient).nullable(),
  shipsComplete: declare.boolean(),
  unit: declare.text(Quantity.UnitCode),
  quantity: declare.decimal(),
  fulfilled: declare.decimal(),
  allocations: declare.json(Reservation.Reservation.fields.allocations),
  isShort: declare.boolean(),
  status: declare.text(Reservation.Status),
});

const declarePromises = (declare: Tables.Declare) => {
  const reservations = declare.entity(
    "inventory_reservations",
    Reservation.ReservationId,
    reservationColumns(declare),
  );
  const incoming = declare.entity("inventory_incoming", IncomingStock.IncomingId, {
    ...ofCompany(declare),
    warehouseId: declare.id(Location.WarehouseId),
    variantId: declare.id(Product.VariantId),
    supply: declare.text(IncomingStock.Supply),
    documentId: declare.text(StockRecord.Text),
    lineId: declare.text(StockRecord.Text),
    unit: declare.text(Quantity.UnitCode),
    quantity: declare.decimal(),
    arrived: declare.decimal(),
    expectedOn: day(declare),
    unitCost: declare.json(StockRecord.Cost).nullable(),
    status: declare.text(IncomingStock.Status),
  });
  return {
    reservations,
    incoming,
    indexes: [
      ...declare.findIndexes(reservations, {}),
      declare.index(
        reservations,
        "line_key",
        [
          reservations.tenantId,
          reservations.companyId,
          reservations.documentId,
          reservations.lineId,
          reservations.variantId,
        ],
        { unique: true },
      ),
      // What is still to leave is a small part of all that ever was.
      declare.index(
        reservations,
        "open_idx",
        [reservations.tenantId, reservations.variantId, reservations.warehouseId],
        {
          where: sql`${reservations.status} IN ('active', 'partially-fulfilled')`.as(
            Schema.Boolean,
          ),
        },
      ),
      ...declare.findIndexes(incoming, {}),
      declare.index(
        incoming,
        "line_key",
        [incoming.tenantId, incoming.companyId, incoming.documentId, incoming.lineId],
        { unique: true },
      ),
      declare.index(
        incoming,
        "open_idx",
        [incoming.tenantId, incoming.variantId, incoming.warehouseId],
        { where: sql`${incoming.status} = 'expected'`.as(Schema.Boolean) },
      ),
    ],
  };
};

const declareValuation = (declare: Tables.Declare) => {
  const costs = declare.entity("inventory_costs", StockCost.CostId, {
    ...ofCompany(declare),
    variantId: declare.id(Product.VariantId),
    method: declare.text(Settings.Method),
    currency: declare.text(Currency.CurrencyCode),
    unit: declare.text(Quantity.UnitCode),
    layers: declare.json(StockCost.StockCost.fields.layers),
    owed: declare.json(StockCost.Owed),
    standard: declare.decimal().named("standard_cost").nullable(),
    last: declare.decimal().named("last_cost").nullable(),
  });
  const entries = declare.entity("inventory_valuation_entries", ValuationEntry.EntryId, {
    ...ofCompany(declare),
    variantId: declare.id(Product.VariantId),
    kind: declare.text(ValuationEntry.Kind),
    moveId: declare.id(StockMove.MoveId).nullable(),
    moveKind: declare.text(StockMove.Kind).nullable(),
    method: declare.text(Settings.Method),
    quantity: declare.decimal(),
    unitCost: declare.json(Money.Money),
    total: declare.json(Money.Money),
    variance: declare.json(Money.Money),
    isProvisional: declare.boolean(),
    accountCategory: declare.text(StockRecord.Text).nullable(),
    source: declare.json(StockRecord.Source).nullable(),
    postedAt: declare.timestamp(),
  });
  return {
    costs,
    entries,
    indexes: [
      ...declare.findIndexes(costs, {}),
      declare.index(costs, "key", [costs.tenantId, costs.companyId, costs.variantId], {
        unique: true,
      }),
      ...declare.findIndexes(entries, { variantId: "id", postedAt: "timestamp" }),
      declare.index(entries, "move_id_idx", [entries.tenantId, entries.moveId], {
        where: isNotNull(entries.moveId),
      }),
    ],
  };
};

const declareCorrections = (declare: Tables.Declare) => {
  const adjustments = declare.entity("inventory_adjustments", StockAdjustment.AdjustmentId, {
    ...filed(declare),
    status: declare.text(StockAdjustment.Status),
    reason: declare.text(StockRecord.ReasonCode),
    notes: declare.text(StockRecord.Text).nullable(),
    lines: declare.json(StockAdjustment.StockAdjustment.fields.lines),
    ...corrected(declare),
  });
  const stocktakes = declare.entity("inventory_stocktakes", Stocktake.StocktakeId, {
    ...filed(declare),
    status: declare.text(Stocktake.Status),
    isBlind: declare.boolean(),
    lines: declare.json(Stocktake.Stocktake.fields.lines),
    ...corrected(declare),
  });
  return {
    adjustments,
    stocktakes,
    indexes: [
      ...declare.findIndexes(adjustments, { status: "text" }),
      declare.index(
        adjustments,
        "number_key",
        [adjustments.tenantId, adjustments.companyId, adjustments.number],
        { unique: true },
      ),
      ...declare.findIndexes(stocktakes, { status: "text" }),
      declare.index(
        stocktakes,
        "number_key",
        [stocktakes.tenantId, stocktakes.companyId, stocktakes.number],
        { unique: true },
      ),
    ],
  };
};

const declareMovements = (declare: Tables.Declare) => {
  const receipts = declare.entity("inventory_receipts", StockReceipt.ReceiptId, {
    ...filed(declare),
    status: declare.text(StockReceipt.Status),
    origin: declare.json(StockReceipt.Origin).nullable(),
    reference: declare.text(StockRecord.Text).nullable(),
    lines: declare.json(StockReceipt.StockReceipt.fields.lines),
    posted: mark(declare),
    cancelled: mark(declare),
  });
  const transfers = declare.entity("inventory_transfers", StockTransfer.TransferId, {
    ...numbered(declare),
    fromWarehouseId: declare.id(Location.WarehouseId),
    toWarehouseId: declare.id(Location.WarehouseId),
    status: declare.text(StockTransfer.Status),
    requestedOn: day(declare),
    expectedOn: day(declare),
    lines: declare.json(StockTransfer.StockTransfer.fields.lines),
    cancelled: mark(declare),
  });
  const shipments = declare.entity("inventory_shipments", Shipment.ShipmentId, {
    ...filed(declare),
    status: declare.text(Shipment.Status),
    recipient: declare.json(Reservation.Recipient).nullable(),
    shipTo: declare.json(PartySnapshot.PartySnapshot).nullable(),
    plannedOn: day(declare),
    lines: declare.json(Shipment.Shipment.fields.lines),
    packages: declare.json(Shipment.Shipment.fields.packages),
    carriage: declare.json(Shipment.Carriage).nullable(),
    shipped: mark(declare),
    delivered: mark(declare),
    cancelled: mark(declare),
  });
  return {
    receipts,
    transfers,
    shipments,
    indexes: [
      ...declare.findIndexes(receipts, { status: "text" }),
      declare.index(
        receipts,
        "number_key",
        [receipts.tenantId, receipts.companyId, receipts.number],
        { unique: true },
      ),
      ...declare.findIndexes(transfers, { status: "text" }),
      declare.index(
        transfers,
        "number_key",
        [transfers.tenantId, transfers.companyId, transfers.number],
        { unique: true },
      ),
      ...declare.findIndexes(shipments, { status: "text" }),
      declare.index(
        shipments,
        "number_key",
        [shipments.tenantId, shipments.companyId, shipments.number],
        { unique: true },
      ),
      // What has yet to leave is a small part of all that ever did.
      declare.index(shipments, "open_idx", [shipments.tenantId, shipments.id], {
        where: sql`${shipments.status} IN ('draft', 'picking', 'packed')`.as(Schema.Boolean),
      }),
    ],
  };
};

const declareRules = (declare: Tables.Declare) => {
  const rules = declare.entity("inventory_replenishment_rules", ReplenishmentRule.RuleId, {
    ...ofCompany(declare),
    warehouseId: declare.id(Location.WarehouseId),
    variantId: declare.id(Product.VariantId),
    unit: declare.text(Quantity.UnitCode),
    policy: declare.json(ReplenishmentRule.Policy),
    safetyStock: declare.decimal(),
    seasons: declare.json(ReplenishmentRule.ReplenishmentRule.fields.seasons),
    route: declare.text(ReplenishmentRule.Route),
    signal: declare.json(ReplenishmentRule.Signal).nullable(),
  });
  return {
    rules,
    indexes: [
      ...declare.findIndexes(rules, {}),
      declare.index(
        rules,
        "key",
        [rules.tenantId, rules.companyId, rules.warehouseId, rules.variantId],
        { unique: true },
      ),
    ],
  };
};

/** What the first version declares, which never changes. */
const first = Tables.make((declare) => {
  const parts = {
    places: declarePlaces(declare),
    stock: declareStock(declare),
    promises: declarePromises(declare),
    valuation: declareValuation(declare),
    corrections: declareCorrections(declare),
    movements: declareMovements(declare),
    rules: declareRules(declare),
  };
  return {
    ...parts.places,
    ...parts.stock,
    ...parts.promises,
    ...parts.valuation,
    ...parts.corrections,
    ...parts.movements,
    ...parts.rules,
    indexes: [
      ...parts.places.indexes,
      ...parts.stock.indexes,
      ...parts.promises.indexes,
      ...parts.valuation.indexes,
      ...parts.corrections.indexes,
      ...parts.movements.indexes,
      ...parts.rules.indexes,
    ],
  };
});

const second = Tables.make((declare) => ({
  moves: declare.entity("inventory_moves", StockMove.MoveId, {
    ...moveColumns(declare),
    dimensions: declare.json(DimensionSet.DimensionSet).nullable(),
  }),
  reservations: declare.entity("inventory_reservations", Reservation.ReservationId, {
    ...reservationColumns(declare),
    dimensions: declare.json(DimensionSet.DimensionSet).nullable(),
  }),
}));

/** The tables as they are now, for the repositories. */
export const tables = Effect.zipWith(first, second, (before, now) => ({ ...before, ...now }));

/** All that a version declares. */
const everything = ({
  indexes,
  ...all
}: Omit<Effect.Success<typeof first>, "moves" | "reservations"> &
  Record<"moves" | "reservations", Tables.Declared>): ReadonlyArray<Tables.Declared> => [
  all.warehouses,
  all.locations,
  all.settings,
  all.lots,
  all.moves,
  all.levels,
  all.reservations,
  all.incoming,
  all.costs,
  all.entries,
  all.receipts,
  all.transfers,
  all.adjustments,
  all.stocktakes,
  all.shipments,
  all.rules,
  ...indexes,
];

/** The migrations that make them. */
export const module = Migrations.make({
  name: "inventory",
  dependsOn: ["core"],
  versions: [
    { id: "0001_create_inventory", declared: Effect.map(first, everything) },
    { id: "0002_add_dimensions", declared: Effect.map(tables, everything) },
  ],
});
