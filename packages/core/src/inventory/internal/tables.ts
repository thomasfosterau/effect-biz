/**
 * The tables of the inventory module: every column, index and migration in
 * this one file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as Effect from "effect/Effect";
import * as Address from "../../Address.js";
import * as Money from "../../Money.js";
import type * as Column from "../../sql/Column.js";
import { writer } from "../../sql/internal/writer.js";
import type * as Migrator from "../../sql/Migrator.js";
import * as SqlRepository from "../../sql/SqlRepository.js";
import * as Tables from "../../sql/Tables.js";
import * as IncomingStock from "../IncomingStock.js";
import * as IncomingStockRepository from "../IncomingStockRepository.js";
import * as Location from "../Location.js";
import * as LocationRepository from "../LocationRepository.js";
import * as Lot from "../Lot.js";
import * as LotRepository from "../LotRepository.js";
import * as Reservation from "../Reservation.js";
import * as ReservationRepository from "../ReservationRepository.js";
import * as Settings from "../Settings.js";
import * as SettingsRepository from "../SettingsRepository.js";
import * as PartySnapshot from "../../party/PartySnapshot.js";
import * as ReplenishmentRule from "../ReplenishmentRule.js";
import * as ReplenishmentRuleRepository from "../ReplenishmentRuleRepository.js";
import * as Shipment from "../Shipment.js";
import * as ShipmentRepository from "../ShipmentRepository.js";
import * as StockAdjustment from "../StockAdjustment.js";
import * as StockAdjustmentRepository from "../StockAdjustmentRepository.js";
import * as StockReceipt from "../StockReceipt.js";
import * as StockReceiptRepository from "../StockReceiptRepository.js";
import * as Stocktake from "../Stocktake.js";
import * as StocktakeRepository from "../StocktakeRepository.js";
import * as StockTransfer from "../StockTransfer.js";
import * as StockTransferRepository from "../StockTransferRepository.js";
import * as StockCost from "../StockCost.js";
import * as StockCostRepository from "../StockCostRepository.js";
import * as StockLevel from "../StockLevel.js";
import * as StockLevelRepository from "../StockLevelRepository.js";
import * as StockMove from "../StockMove.js";
import * as StockMoveRepository from "../StockMoveRepository.js";
import * as StockRecord from "../StockRecord.js";
import * as ValuationEntry from "../ValuationEntry.js";
import * as ValuationEntryRepository from "../ValuationEntryRepository.js";
import * as Warehouse from "../Warehouse.js";
import * as WarehouseRepository from "../WarehouseRepository.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    warehouses: Tables.name("inventory_warehouses"),
    locations: Tables.name("inventory_locations"),
    settings: Tables.name("inventory_settings"),
    lots: Tables.name("inventory_lots"),
    moves: Tables.name("inventory_moves"),
    levels: Tables.name("inventory_levels"),
    reservations: Tables.name("inventory_reservations"),
    costs: Tables.name("inventory_costs"),
    entries: Tables.name("inventory_valuation_entries"),
    incoming: Tables.name("inventory_incoming"),
    receipts: Tables.name("inventory_receipts"),
    transfers: Tables.name("inventory_transfers"),
    adjustments: Tables.name("inventory_adjustments"),
    stocktakes: Tables.name("inventory_stocktakes"),
    shipments: Tables.name("inventory_shipments"),
    rules: Tables.name("inventory_replenishment_rules"),
  },
  { concurrency: 1 },
);

const warehouse = Warehouse.Warehouse.fields;

/** How warehouses are stored in `table`. */
export const warehouseOptions = (table: string) =>
  ({
    table,
    entity: WarehouseRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: warehouse.companyId,
      code: warehouse.code,
      name: warehouse.name,
      address: columns.nullable(columns.json(Address.Address)),
      timeZone: warehouse.timeZone,
      defaults: columns.json(warehouse.defaults),
    }),
    filterable: { companyId: "id", code: "text", name: "text" },
    searchable: ["code", "name"],
  }) as const;

const location = Location.Location.fields;

/** How locations are stored in `table`. */
export const locationOptions = (table: string) =>
  ({
    table,
    entity: LocationRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: location.companyId,
      warehouseId: location.warehouseId,
      parentId: location.parentId,
      code: location.code,
      name: location.name,
      kind: location.kind,
      isPickable: columns.boolean,
      isStorable: columns.boolean,
      capacity: columns.nullable(columns.json(Location.Capacity)),
    }),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      code: "text",
      kind: "text",
      isPickable: "boolean",
    },
    searchable: ["code"],
  }) as const;

const settings = Settings.Settings.fields;

/** How settings are stored in `table`. */
export const settingsOptions = (table: string) =>
  ({
    table,
    entity: SettingsRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: settings.companyId,
      negativeStock: settings.negativeStock,
      expiredStock: settings.expiredStock,
      valuation: columns.nullable(columns.json(Settings.Valuation)),
      approveAbove: columns.nullable(columns.json(Money.Money)),
      revaluations: columns.json(settings.revaluations),
    }),
    filterable: { companyId: "id" },
  }) as const;

const lot = Lot.Lot.fields;

/** How lots and serial numbers are stored in `table`. */
export const lotOptions = (table: string) =>
  ({
    table,
    entity: LotRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: lot.companyId,
      variantId: lot.variantId,
      kind: lot.kind,
      code: lot.code,
      manufacturedOn: lot.manufacturedOn,
      expiresOn: lot.expiresOn,
      supplierReference: lot.supplierReference,
      whereabouts: columns.nullable(columns.json(Lot.Whereabouts)),
    }),
    filterable: { companyId: "id", variantId: "id", kind: "text", code: "text" },
    searchable: ["code"],
  }) as const;

const move = StockMove.StockMove.fields;

/** How moves are stored in `table`. */
export const moveOptions = (table: string) =>
  ({
    table,
    entity: StockMoveRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: move.companyId,
      postingId: move.postingId,
      type: move.type,
      variantId: move.variantId,
      lotId: move.lotId,
      quantity: columns.json(move.quantity),
      entered: columns.json(move.entered),
      from: columns.json(move.from),
      to: columns.json(move.to),
      source: columns.nullable(columns.json(StockRecord.Source)),
      reason: move.reason,
      reversesId: move.reversesId,
      postedAt: columns.timestamp,
    }),
    columns: { type: "move_type", from: "from_place", to: "to_place" },
    filterable: {
      companyId: "id",
      postingId: "id",
      type: "text",
      variantId: "id",
      postedAt: "timestamp",
    },
  }) as const;

const level = StockLevel.StockLevel.fields;

/** How levels are stored in `table`. */
export const levelOptions = (table: string) =>
  ({
    table,
    entity: StockLevelRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: level.companyId,
      warehouseId: level.warehouseId,
      locationId: level.locationId,
      variantId: level.variantId,
      lotId: level.lotId,
      unit: level.unit,
      onHand: columns.decimal,
      reserved: level.reserved,
      isEmpty: columns.boolean,
      countedAt: columns.nullable(columns.timestamp),
    }),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      locationId: "id",
      variantId: "id",
      onHand: "decimal",
      isEmpty: "boolean",
    },
  }) as const;

const reservation = Reservation.Reservation.fields;

/** How reservations are stored in `table`, what is set aside for each with it. */
export const reservationOptions = (table: string) =>
  ({
    table,
    entity: ReservationRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: reservation.companyId,
      warehouseId: reservation.warehouseId,
      variantId: reservation.variantId,
      demand: reservation.demand,
      documentId: reservation.documentId,
      lineId: reservation.lineId,
      lotId: reservation.lotId,
      locationId: reservation.locationId,
      requestedOn: reservation.requestedOn,
      priority: reservation.priority,
      recipient: columns.nullable(columns.json(Reservation.Recipient)),
      shipsComplete: columns.boolean,
      unit: reservation.unit,
      quantity: reservation.quantity,
      fulfilled: reservation.fulfilled,
      allocations: columns.json(reservation.allocations),
      isShort: columns.boolean,
      status: reservation.status,
    }),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      variantId: "id",
      demand: "text",
      documentId: "text",
      isShort: "boolean",
      status: "text",
    },
  }) as const;

const cost = StockCost.StockCost.fields;

/** How what stock is worth is stored in `table`, its layers with it. */
export const costOptions = (table: string) =>
  ({
    table,
    entity: StockCostRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: cost.companyId,
      variantId: cost.variantId,
      method: cost.method,
      currency: cost.currency,
      unit: cost.unit,
      layers: columns.json(cost.layers),
      owed: columns.json(cost.owed),
      standard: cost.standard,
      last: cost.last,
    }),
    columns: { standard: "standard_cost", last: "last_cost" },
    filterable: { companyId: "id", variantId: "id", method: "text" },
  }) as const;

const entry = ValuationEntry.ValuationEntry.fields;

/** How valuation entries are stored in `table`. */
export const entryOptions = (table: string) =>
  ({
    table,
    entity: ValuationEntryRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: entry.companyId,
      variantId: entry.variantId,
      kind: entry.kind,
      moveId: entry.moveId,
      type: entry.type,
      method: entry.method,
      quantity: columns.decimal,
      unitCost: columns.json(entry.unitCost),
      total: columns.json(entry.total),
      variance: columns.json(entry.variance),
      isProvisional: columns.boolean,
      accountCategory: entry.accountCategory,
      source: columns.nullable(columns.json(StockRecord.Source)),
      postedAt: columns.timestamp,
    }),
    columns: { type: "move_type" },
    filterable: {
      companyId: "id",
      variantId: "id",
      kind: "text",
      isProvisional: "boolean",
      postedAt: "timestamp",
    },
  }) as const;

const incoming = IncomingStock.IncomingStock.fields;

/** How incoming stock is stored in `table`. */
export const incomingOptions = (table: string) =>
  ({
    table,
    entity: IncomingStockRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: incoming.companyId,
      warehouseId: incoming.warehouseId,
      variantId: incoming.variantId,
      supply: incoming.supply,
      documentId: incoming.documentId,
      lineId: incoming.lineId,
      unit: incoming.unit,
      quantity: incoming.quantity,
      arrived: incoming.arrived,
      expectedOn: incoming.expectedOn,
      unitCost: columns.nullable(columns.json(Money.Money)),
      status: incoming.status,
    }),
    filterable: {
      companyId: "id",
      warehouseId: "id",
      variantId: "id",
      supply: "text",
      documentId: "text",
      status: "text",
    },
  }) as const;

const mark = (columns: Column.Columns) => columns.nullable(columns.json(StockRecord.Mark));

const receipt = StockReceipt.StockReceipt.fields;

/** How receipts are stored in `table`. */
export const receiptOptions = (table: string) =>
  ({
    table,
    entity: StockReceiptRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: receipt.companyId,
      number: receipt.number,
      warehouseId: receipt.warehouseId,
      status: receipt.status,
      origin: columns.nullable(columns.json(StockReceipt.Origin)),
      reference: receipt.reference,
      lines: columns.json(receipt.lines),
      postingId: receipt.postingId,
      posted: mark(columns),
      cancelled: mark(columns),
    }),
    columns: { number: "document_number" },
    filterable: { companyId: "id", number: "text", warehouseId: "id", status: "text" },
    searchable: ["number"],
  }) as const;

const transfer = StockTransfer.StockTransfer.fields;

/** How transfers are stored in `table`. */
export const transferOptions = (table: string) =>
  ({
    table,
    entity: StockTransferRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: transfer.companyId,
      number: transfer.number,
      fromWarehouseId: transfer.fromWarehouseId,
      toWarehouseId: transfer.toWarehouseId,
      status: transfer.status,
      requestedOn: transfer.requestedOn,
      expectedOn: transfer.expectedOn,
      lines: columns.json(transfer.lines),
      cancelled: mark(columns),
    }),
    columns: { number: "document_number" },
    filterable: {
      companyId: "id",
      number: "text",
      fromWarehouseId: "id",
      toWarehouseId: "id",
      status: "text",
    },
    searchable: ["number"],
  }) as const;

/** What adjustments and stocktakes have alike. */
const corrected = (columns: Column.Columns) => ({
  value: columns.nullable(columns.json(Money.Money)),
  submission: columns.nullable(columns.json(StockRecord.Submission)),
});

const adjustment = StockAdjustment.StockAdjustment.fields;

/** How adjustments are stored in `table`. */
export const adjustmentOptions = (table: string) =>
  ({
    table,
    entity: StockAdjustmentRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: adjustment.companyId,
      number: adjustment.number,
      warehouseId: adjustment.warehouseId,
      status: adjustment.status,
      reason: adjustment.reason,
      notes: adjustment.notes,
      lines: columns.json(adjustment.lines),
      ...corrected(columns),
      postingId: adjustment.postingId,
    }),
    columns: { number: "document_number", value: "total_value" },
    filterable: {
      companyId: "id",
      number: "text",
      warehouseId: "id",
      status: "text",
      reason: "text",
    },
    searchable: ["number"],
  }) as const;

const stocktake = Stocktake.Stocktake.fields;

/** How stocktakes are stored in `table`. */
export const stocktakeOptions = (table: string) =>
  ({
    table,
    entity: StocktakeRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: stocktake.companyId,
      number: stocktake.number,
      warehouseId: stocktake.warehouseId,
      status: stocktake.status,
      isBlind: columns.boolean,
      lines: columns.json(stocktake.lines),
      ...corrected(columns),
      postingId: stocktake.postingId,
    }),
    columns: { number: "document_number", value: "total_value" },
    filterable: { companyId: "id", number: "text", warehouseId: "id", status: "text" },
    searchable: ["number"],
  }) as const;

const shipment = Shipment.Shipment.fields;

/** How shipments are stored in `table`. */
export const shipmentOptions = (table: string) =>
  ({
    table,
    entity: ShipmentRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: shipment.companyId,
      number: shipment.number,
      warehouseId: shipment.warehouseId,
      status: shipment.status,
      recipient: columns.nullable(columns.json(Reservation.Recipient)),
      shipTo: columns.nullable(columns.json(PartySnapshot.PartySnapshot)),
      plannedOn: shipment.plannedOn,
      lines: columns.json(shipment.lines),
      packages: columns.json(shipment.packages),
      carriage: columns.nullable(columns.json(Shipment.Carriage)),
      postingId: shipment.postingId,
      shipped: mark(columns),
      delivered: mark(columns),
      cancelled: mark(columns),
    }),
    columns: { number: "document_number" },
    filterable: { companyId: "id", number: "text", warehouseId: "id", status: "text" },
    searchable: ["number"],
  }) as const;

const rule = ReplenishmentRule.ReplenishmentRule.fields;

/** How replenishment rules are stored in `table`. */
export const ruleOptions = (table: string) =>
  ({
    table,
    entity: ReplenishmentRuleRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: rule.companyId,
      warehouseId: rule.warehouseId,
      variantId: rule.variantId,
      unit: rule.unit,
      policy: columns.json(rule.policy),
      safetyStock: rule.safetyStock,
      seasons: columns.json(rule.seasons),
      route: rule.route,
      signal: columns.nullable(columns.json(ReplenishmentRule.Signal)),
    }),
    filterable: { companyId: "id", warehouseId: "id", variantId: "id", route: "text" },
  }) as const;

const createWarehouses: Migrator.Migration = {
  id: "0001_create_inventory_warehouses",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, owner, audit, sparse } = yield* writer();
    const { warehouses, locations, settings: rules } = yield* names;
    return [
      sql`CREATE TABLE ${sql(warehouses)} (
        ${owner},
        code text NOT NULL,
        name text NOT NULL,
        address ${json},
        time_zone text NOT NULL,
        defaults ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(warehouseOptions(warehouses), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_warehouses_code_key`)} ON ${sql(warehouses)} (tenant_id, company_id, lower(code))`,
      sql`CREATE TABLE ${sql(locations)} (
        ${owner},
        warehouse_id ${id} NOT NULL,
        parent_id ${id},
        code text NOT NULL,
        name text,
        kind text NOT NULL,
        is_pickable ${boolean} NOT NULL,
        is_storable ${boolean} NOT NULL,
        capacity ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(locationOptions(locations), ["warehouseId"])),
      sparse(locations, "inventory_locations", "parent_id"),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_locations_code_key`)} ON ${sql(locations)} (tenant_id, warehouse_id, lower(code))`,
      sql`CREATE TABLE ${sql(rules)} (
        ${owner},
        negative_stock text NOT NULL,
        expired_stock text NOT NULL,
        valuation ${json},
        approve_above ${json},
        revaluations ${json} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(settingsOptions(rules), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_settings_company_key`)} ON ${sql(rules)} (tenant_id, company_id)`,
    ];
  }),
};

const createStock: Migrator.Migration = {
  id: "0002_create_inventory_stock",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, decimal, timestamp, owner, audit, sparse } =
      yield* writer();
    const { lots, moves, levels } = yield* names;
    return [
      sql`CREATE TABLE ${sql(lots)} (
        ${owner},
        variant_id ${id} NOT NULL,
        kind text NOT NULL,
        code text NOT NULL,
        manufactured_on text,
        expires_on text,
        supplier_reference text,
        whereabouts ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(lotOptions(lots), ["code"])),
      sparse(lots, "inventory_lots", "expires_on"),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_lots_code_key`)} ON ${sql(lots)} (tenant_id, company_id, variant_id, code)`,
      sql`CREATE TABLE ${sql(moves)} (
        ${owner},
        posting_id ${id} NOT NULL,
        move_type text NOT NULL,
        variant_id ${id} NOT NULL,
        lot_id ${id},
        quantity ${json} NOT NULL,
        entered ${json} NOT NULL,
        from_place ${json} NOT NULL,
        to_place ${json} NOT NULL,
        source ${json},
        reason text,
        reverses_id ${id},
        posted_at ${timestamp} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(moveOptions(moves), ["postingId", "variantId"])),
      sparse(moves, "inventory_moves", "lot_id"),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_moves_reverses_key`)} ON ${sql(moves)} (tenant_id, reverses_id) WHERE reverses_id IS NOT NULL`,
      sql`CREATE TABLE ${sql(levels)} (
        ${owner},
        warehouse_id ${id} NOT NULL,
        location_id ${id} NOT NULL,
        variant_id ${id} NOT NULL,
        lot_id ${id},
        unit text NOT NULL,
        on_hand ${decimal} NOT NULL,
        reserved ${decimal} NOT NULL,
        is_empty ${boolean} NOT NULL,
        counted_at ${timestamp},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(levelOptions(levels), ["locationId"])),
      sparse(levels, "inventory_levels", "lot_id"),
      // What is there is a small part of all that ever was.
      sql`CREATE INDEX ${sql(`${prefix}inventory_levels_held_idx`)} ON ${sql(levels)} (tenant_id, variant_id, warehouse_id) WHERE NOT is_empty`,
      // One level of each variant and lot in a location: two at once are a conflict.
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_levels_key`)} ON ${sql(levels)} (tenant_id, company_id, variant_id, location_id) WHERE lot_id IS NULL`,
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_levels_lot_key`)} ON ${sql(levels)} (tenant_id, company_id, variant_id, location_id, lot_id) WHERE lot_id IS NOT NULL`,
    ];
  }),
};

const createReservations: Migrator.Migration = {
  id: "0003_create_inventory_reservations",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, decimal, key, audit } = yield* writer();
    const { reservations, incoming: arriving } = yield* names;
    return [
      sql`CREATE TABLE ${sql(reservations)} (
        ${key},
        warehouse_id ${id} NOT NULL,
        variant_id ${id} NOT NULL,
        demand text NOT NULL,
        document_id text NOT NULL,
        line_id text NOT NULL,
        lot_id ${id},
        location_id ${id},
        requested_on text,
        priority integer NOT NULL,
        recipient ${json},
        ships_complete ${boolean} NOT NULL,
        unit text NOT NULL,
        quantity ${decimal} NOT NULL,
        fulfilled ${decimal} NOT NULL,
        allocations ${json} NOT NULL,
        is_short ${boolean} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(reservationOptions(reservations), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_reservations_line_key`)} ON ${sql(reservations)} (tenant_id, company_id, document_id, line_id, variant_id)`,
      // What is still to leave is a small part of all that ever was.
      sql`CREATE INDEX ${sql(`${prefix}inventory_reservations_open_idx`)} ON ${sql(reservations)} (tenant_id, variant_id, warehouse_id) WHERE status IN ('active', 'partially-fulfilled')`,
      sql`CREATE TABLE ${sql(arriving)} (
        ${key},
        warehouse_id ${id} NOT NULL,
        variant_id ${id} NOT NULL,
        supply text NOT NULL,
        document_id text NOT NULL,
        line_id text NOT NULL,
        unit text NOT NULL,
        quantity ${decimal} NOT NULL,
        arrived ${decimal} NOT NULL,
        expected_on text,
        unit_cost ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(incomingOptions(arriving), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_incoming_line_key`)} ON ${sql(arriving)} (tenant_id, company_id, document_id, line_id)`,
      sql`CREATE INDEX ${sql(`${prefix}inventory_incoming_open_idx`)} ON ${sql(arriving)} (tenant_id, variant_id, warehouse_id) WHERE status = 'expected'`,
    ];
  }),
};

const createValuation: Migrator.Migration = {
  id: "0004_create_inventory_valuation",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, decimal, timestamp, owner, audit, sparse } =
      yield* writer();
    const { costs, entries } = yield* names;
    return [
      sql`CREATE TABLE ${sql(costs)} (
        ${owner},
        variant_id ${id} NOT NULL,
        method text NOT NULL,
        currency text NOT NULL,
        unit text NOT NULL,
        layers ${json} NOT NULL,
        owed ${json} NOT NULL,
        standard_cost ${decimal},
        last_cost ${decimal},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(costOptions(costs), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_costs_key`)} ON ${sql(costs)} (tenant_id, company_id, variant_id)`,
      sql`CREATE TABLE ${sql(entries)} (
        ${owner},
        variant_id ${id} NOT NULL,
        kind text NOT NULL,
        move_id ${id},
        move_type text,
        method text NOT NULL,
        quantity ${decimal} NOT NULL,
        unit_cost ${json} NOT NULL,
        total ${json} NOT NULL,
        variance ${json} NOT NULL,
        is_provisional ${boolean} NOT NULL,
        account_category text,
        source ${json},
        posted_at ${timestamp} NOT NULL,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(entryOptions(entries), ["variantId", "postedAt"])),
      sparse(entries, "inventory_valuation_entries", "move_id"),
    ];
  }),
};

const createDocuments: Migrator.Migration = {
  id: "0005_create_inventory_documents",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, decimal, key, owner, audit, unique } = yield* writer();
    const { receipts, transfers, adjustments, stocktakes, shipments, rules } = yield* names;
    /** The columns of a document of one warehouse. */
    const filed = sql`${key},
        document_number text NOT NULL,
        warehouse_id ${id} NOT NULL,
        lines ${json} NOT NULL,
        posting_id ${id}`;
    return [
      sql`CREATE TABLE ${sql(receipts)} (
        ${filed},
        origin ${json},
        reference text,
        posted ${json},
        cancelled ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(receiptOptions(receipts), ["status"])),
      unique(receipts, "inventory_receipts"),
      sql`CREATE TABLE ${sql(transfers)} (
        ${key},
        document_number text NOT NULL,
        from_warehouse_id ${id} NOT NULL,
        to_warehouse_id ${id} NOT NULL,
        requested_on text,
        expected_on text,
        lines ${json} NOT NULL,
        cancelled ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(transferOptions(transfers), ["status"])),
      unique(transfers, "inventory_transfers"),
      sql`CREATE TABLE ${sql(adjustments)} (
        ${filed},
        reason text NOT NULL,
        notes text,
        total_value ${json},
        submission ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(adjustmentOptions(adjustments), ["status"])),
      unique(adjustments, "inventory_adjustments"),
      sql`CREATE TABLE ${sql(stocktakes)} (
        ${filed},
        is_blind ${boolean} NOT NULL,
        total_value ${json},
        submission ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(stocktakeOptions(stocktakes), ["status"])),
      unique(stocktakes, "inventory_stocktakes"),
      sql`CREATE TABLE ${sql(shipments)} (
        ${filed},
        recipient ${json},
        ship_to ${json},
        planned_on text,
        packages ${json} NOT NULL,
        carriage ${json},
        shipped ${json},
        delivered ${json},
        cancelled ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(shipmentOptions(shipments), ["status"])),
      unique(shipments, "inventory_shipments"),
      // What has yet to leave is a small part of all that ever did.
      sql`CREATE INDEX ${sql(`${prefix}inventory_shipments_open_idx`)} ON ${sql(shipments)} (tenant_id, id) WHERE status IN ('draft', 'picking', 'packed')`,
      sql`CREATE TABLE ${sql(rules)} (
        ${owner},
        warehouse_id ${id} NOT NULL,
        variant_id ${id} NOT NULL,
        unit text NOT NULL,
        policy ${json} NOT NULL,
        safety_stock ${decimal} NOT NULL,
        seasons ${json} NOT NULL,
        route text NOT NULL,
        signal ${json},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(ruleOptions(rules), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}inventory_replenishment_rules_key`)} ON ${sql(rules)} (tenant_id, company_id, warehouse_id, variant_id)`,
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [
  createWarehouses,
  createStock,
  createReservations,
  createValuation,
  createDocuments,
];
