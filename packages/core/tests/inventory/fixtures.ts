import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as P from "effect/Predicate";
import * as Arrivals from "../../src/inventory/Arrivals.ts";
import * as IncomingStockRepository from "../../src/inventory/IncomingStockRepository.ts";
import * as InventorySettings from "../../src/inventory/InventorySettings.ts";
import type * as Location from "../../src/inventory/Location.ts";
import * as LocationRepository from "../../src/inventory/LocationRepository.ts";
import * as Locations from "../../src/inventory/Locations.ts";
import * as LotRepository from "../../src/inventory/LotRepository.ts";
import * as Lots from "../../src/inventory/Lots.ts";
import * as Reservation from "../../src/inventory/Reservation.ts";
import * as ReservationRepository from "../../src/inventory/ReservationRepository.ts";
import * as Reservations from "../../src/inventory/Reservations.ts";
import type * as Settings from "../../src/inventory/Settings.ts";
import * as SettingsRepository from "../../src/inventory/SettingsRepository.ts";
import * as Stock from "../../src/inventory/Stock.ts";
import * as StockCostRepository from "../../src/inventory/StockCostRepository.ts";
import * as StockLevelRepository from "../../src/inventory/StockLevelRepository.ts";
import type * as StockMove from "../../src/inventory/StockMove.ts";
import * as StockMoveRepository from "../../src/inventory/StockMoveRepository.ts";
import type * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as ValuationEntryRepository from "../../src/inventory/ValuationEntryRepository.ts";
import * as Valuations from "../../src/inventory/Valuations.ts";
import * as WarehouseRepository from "../../src/inventory/WarehouseRepository.ts";
import type * as Warehouse from "../../src/inventory/Warehouse.ts";
import * as Warehouses from "../../src/inventory/Warehouses.ts";
import * as StockReceiptRepository from "../../src/inventory/StockReceiptRepository.ts";
import * as StockTransferRepository from "../../src/inventory/StockTransferRepository.ts";
import * as StockAdjustmentRepository from "../../src/inventory/StockAdjustmentRepository.ts";
import * as StocktakeRepository from "../../src/inventory/StocktakeRepository.ts";
import * as ShipmentRepository from "../../src/inventory/ShipmentRepository.ts";
import * as ReplenishmentRuleRepository from "../../src/inventory/ReplenishmentRuleRepository.ts";
import * as Receipts from "../../src/inventory/Receipts.ts";
import * as Transfers from "../../src/inventory/Transfers.ts";
import * as Adjustments from "../../src/inventory/Adjustments.ts";
import * as Stocktakes from "../../src/inventory/Stocktakes.ts";
import * as Shipments from "../../src/inventory/Shipments.ts";
import * as ReplenishmentRules from "../../src/inventory/ReplenishmentRules.ts";
import * as StockReceipt from "../../src/inventory/StockReceipt.ts";
import * as StockTransfer from "../../src/inventory/StockTransfer.ts";
import * as StockAdjustment from "../../src/inventory/StockAdjustment.ts";
import * as Stocktake from "../../src/inventory/Stocktake.ts";
import * as Shipment from "../../src/inventory/Shipment.ts";
import * as Carriers from "../../src/inventory/Carriers.ts";
import * as ShippingAddresses from "../../src/inventory/ShippingAddresses.ts";
import * as SalesReturns from "../../src/sales/SalesReturns.ts";
import * as Purchasing from "../purchasing/fixtures.ts";
import * as Sales from "../sales/fixtures.ts";

export {
  amountOf,
  as,
  AUD,
  day,
  decimal,
  first,
  handleAll,
  money,
  newProduct,
  quantity,
  refusalOf,
  show,
  takeEvents,
  unit,
} from "../purchasing/fixtures.ts";
const { amountOf, first, money, quantity } = Purchasing;

const catalogues = [
  Warehouses.actions,
  Locations.actions,
  InventorySettings.actions,
  Lots.actions,
  Stock.actions,
  Reservations.actions,
  Valuations.actions,
  Arrivals.actions,
  Receipts.actions,
  Transfers.actions,
  Adjustments.actions,
  Stocktakes.actions,
  Shipments.actions,
  ReplenishmentRules.actions,
  SalesReturns.actions,
];

/** Where a suite keeps its data. */
export type Stores =
  | Purchasing.Stores
  | WarehouseRepository.WarehouseRepository
  | LocationRepository.LocationRepository
  | SettingsRepository.SettingsRepository
  | LotRepository.LotRepository
  | StockMoveRepository.StockMoveRepository
  | StockLevelRepository.StockLevelRepository
  | ReservationRepository.ReservationRepository
  | StockCostRepository.StockCostRepository
  | ValuationEntryRepository.ValuationEntryRepository
  | IncomingStockRepository.IncomingStockRepository
  | StockReceiptRepository.StockReceiptRepository
  | StockTransferRepository.StockTransferRepository
  | StockAdjustmentRepository.StockAdjustmentRepository
  | StocktakeRepository.StocktakeRepository
  | ShipmentRepository.ShipmentRepository
  | ReplenishmentRuleRepository.ReplenishmentRuleRepository;

/** The inventory services over `stores`, with everything beneath them exposed. */
export const servicesOver = <E>(
  stores: Layer.Layer<Stores, E>,
  carriers: Layer.Layer<Carriers.Carriers> = Carriers.layerNone,
) =>
  Layer.mergeAll(
    Warehouses.layer,
    Locations.layer,
    InventorySettings.layer,
    Lots.layer,
    Stock.layer,
    Reservations.layer,
    Valuations.layer,
    Arrivals.layer,
    Receipts.layer,
    Transfers.layer,
    Adjustments.layer,
    Stocktakes.layer,
    Shipments.layer,
    ReplenishmentRules.layer,
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(carriers, ShippingAddresses.layerNone)),
    Layer.provideMerge(Purchasing.servicesWith<Stores, E>(stores, catalogues)),
  );

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** Everything in memory. */
export const storesMemory = Layer.mergeAll(
  WarehouseRepository.layerMemory,
  LocationRepository.layerMemory,
  SettingsRepository.layerMemory,
  LotRepository.layerMemory,
  StockMoveRepository.layerMemory,
  StockLevelRepository.layerMemory,
  ReservationRepository.layerMemory,
  StockCostRepository.layerMemory,
  ValuationEntryRepository.layerMemory,
  IncomingStockRepository.layerMemory,
  StockReceiptRepository.layerMemory,
  StockTransferRepository.layerMemory,
  StockAdjustmentRepository.layerMemory,
  StocktakeRepository.layerMemory,
  ShipmentRepository.layerMemory,
  ReplenishmentRuleRepository.layerMemory,
).pipe(Layer.provideMerge(Purchasing.storesMemory));

/** Runs a case as Ana, for a new company. */
export const inCompany = Sales.inCompanyWith([
  ...Purchasing.documents,
  ["GR", StockReceipt.documentType],
  ["TR", StockTransfer.documentType],
  ["ADJ", StockAdjustment.documentType],
  ["ST", Stocktake.documentType],
  ["SH", Shipment.documentType],
]);

/** What is outside every warehouse. */
export const outside = (what: StockRecord.Outside): StockRecord.Place => ({
  _tag: "Outside",
  outside: what,
});

/** One of a warehouse's own locations, or another. */
export const inside = (
  { id: warehouseId, defaults }: Pick<Warehouse.Warehouse, "id" | "defaults">,
  where: keyof Warehouse.Warehouse["defaults"] | Pick<Location.Location, "id"> = "stock",
): StockRecord.Place => ({
  _tag: "Location",
  warehouseId,
  locationId: P.isString(where) ? defaults[where] : where.id,
});

/** What a case is about. */
export interface What {
  readonly variantId: Product.VariantId;
}

/** Creates a warehouse in the current company. */
export const newWarehouse = (code: string) =>
  Warehouses.Warehouses.use((warehouses) => warehouses.create({ code, name: `Warehouse ${code}` }));

/** Says how the company keeps its stock. */
export const configure = (input: Settings.ConfigureInput = {}) =>
  InventorySettings.InventorySettings.use((settings) =>
    settings.configure({ valuation: { method: "fifo" }, ...input }),
  );

/** Sydney with mugs that are valued first in, first out, and none of them there. */
export const newShelf = Effect.fnUntraced(function* (input: Settings.ConfigureInput = {}) {
  yield* configure(input);
  return {
    sydney: yield* newWarehouse("SYD"),
    mug: yield* Purchasing.newProduct("Mug"),
  };
});

type LineInput = Partial<Omit<StockMove.Line, "variantId">>;

/** Posts moves of the current company. */
export const post = Effect.fnUntraced(function* (
  kind: StockMove.Kind,
  lines: ReadonlyArray<StockMove.Line>,
  input: Partial<StockMove.PostInput> = {},
) {
  const stock = yield* Stock.Stock;
  return yield* stock.post({ companyId: yield* Tenancy.currentCompany, kind, lines, ...input });
});

/** Has some of a variant come from a supplier to where the warehouse keeps stock. */
export const receive = (
  warehouse: Warehouse.Warehouse,
  { variantId }: What,
  amount: string,
  cost = "4",
  line: LineInput = {},
) =>
  post("receipt", [
    {
      variantId,
      quantity: quantity(amount),
      from: outside("supplier"),
      to: inside(warehouse),
      unitCost: money(cost),
      ...line,
    },
  ]);

/** Has some of a variant go to a customer. */
export const issue = (
  warehouse: Warehouse.Warehouse,
  { variantId }: What,
  amount: string,
  line: LineInput = {},
) =>
  post("issue", [
    {
      variantId,
      quantity: quantity(amount),
      from: inside(warehouse),
      to: outside("customer"),
      ...line,
    },
  ]);

/** What there is of a variant by location, with what is set aside: `"6 (2)"`. */
export const levelsOf = Effect.fnUntraced(function* ({ variantId }: What) {
  const stock = yield* Stock.Stock;
  const { items } = yield* stock.levels({ eq: { variantId, isEmpty: false } });
  return Arr.sort(
    Arr.map(
      items,
      ({ onHand, reserved }) =>
        `${amountOf({ amount: onHand })} (${amountOf({ amount: reserved })})`,
    ),
    O.String,
  );
});

/** Asks for some of a variant for a document of one line. */
export const need = Effect.fnUntraced(function* (
  { id: warehouseId }: Pick<Warehouse.Warehouse, "id">,
  { variantId }: What,
  documentId: string,
  amount: string,
  line: Partial<Reservation.DemandLine> = {},
  input: Partial<Reservation.RequestInput> = {},
) {
  const reservations = yield* Reservations.Reservations;
  return first(
    yield* reservations.request({
      companyId: yield* Tenancy.currentCompany,
      demand: "sales-order",
      documentId,
      lines: [{ lineId: "1", variantId, quantity: quantity(amount), warehouseId, ...line }],
      ...input,
    }),
  );
});

/** What is set aside for each document, and what waits: `"A 3+2"`. */
export const promisesOf = Effect.fnUntraced(function* ({ variantId }: What) {
  const reservations = yield* Reservations.Reservations;
  const { items } = yield* reservations.find({ eq: { variantId } });
  return Arr.sort(
    Arr.map(
      items,
      (each) =>
        `${each.documentId} ${amountOf({ amount: Reservation.reservedOf(each) })}+${amountOf({
          amount: Reservation.backorderedOf(each),
        })}${each.status === "active" ? "" : ` ${each.status}`}`,
    ),
    O.String,
  );
});

/** What a variant's stock is worth in the current company: `"6 worth 24"`. */
export const worthOf = Effect.fnUntraced(function* ({ variantId }: What) {
  const valuations = yield* Valuations.Valuations;
  const { lines } = yield* valuations.report({
    companyId: yield* Tenancy.currentCompany,
    variantIds: [variantId],
  });
  return Option.match(Arr.head(lines), {
    onNone: () => "none",
    onSome: ({ quantity: held, value }) =>
      `${amountOf({ amount: held })} worth ${amountOf({ amount: value })}`,
  });
});

/** The value in an option that a case is sure of. */
export const some = <A>(option: Option.Option<A>): A =>
  Option.getOrElse(option, () => expect.unreachable("There is nothing there"));
