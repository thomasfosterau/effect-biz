import * as LookUp from "../../src/LookUp.ts";
import * as SalesLink from "../../src/inventory/SalesLink.ts";
import * as PurchasingLink from "../../src/inventory/PurchasingLink.ts";
import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Inventory from "../../src/inventory/Inventory.ts";
import * as PurchasingStorage from "../../src/purchasing/Purchasing.ts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import type * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import type * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as Valuations from "@thomasfosterau/effect-biz/inventory/Valuations";
import type * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
import * as Adjustments from "@thomasfosterau/effect-biz/inventory/Adjustments";
import * as Stocktakes from "@thomasfosterau/effect-biz/inventory/Stocktakes";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockTransfer from "@thomasfosterau/effect-biz/inventory/StockTransfer";
import * as StockAdjustment from "@thomasfosterau/effect-biz/inventory/StockAdjustment";
import * as Stocktake from "@thomasfosterau/effect-biz/inventory/Stocktake";
import * as Shipment from "@thomasfosterau/effect-biz/inventory/Shipment";
import * as Carriers from "@thomasfosterau/effect-biz/inventory/Carriers";
import * as ShippingAddresses from "@thomasfosterau/effect-biz/inventory/ShippingAddresses";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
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

const catalogues: Parameters<typeof Purchasing.servicesWith>[1] = [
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

/** Where a suite keeps its data: a database, and the stores of the modules beneath inventory. */
export type Stores = Purchasing.Stores;

/** The inventory services over `stores`, with everything beneath them exposed, and what a suite adds. */
export const servicesOver = <E>(
  stores: Layer.Layer<Stores, E>,
  carriers: Layer.Layer<Carriers.Carriers> = Carriers.layerNone,
  more: typeof catalogues = [],
  others: Parameters<typeof Purchasing.servicesWith>[2] = [],
) =>
  Layer.merge(
    Inventory.layer,
    PurchasingStorage.layerReturns.pipe(Layer.provide(PurchasingLink.layerReturnedGoods)),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(carriers, ShippingAddresses.layerNone)),
    Layer.provideMerge(
      Purchasing.servicesWith<Stores, E>(
        stores,
        [...catalogues, ...more],
        [
          ...LookUp.policies([Inventory.lookUp, SalesLink.lookUp, PurchasingLink.lookUp]),
          ...others,
        ],
      ),
    ),
  );

/** What {@link servicesOver} gives. */
export type Services = Layer.Success<ReturnType<typeof servicesOver>>;

/** The documents that are numbered, with the letters their numbers begin with. */
export const numbered: typeof Sales.numbered = [
  ...Purchasing.documents,
  ["GR", StockReceipt.documentType],
  ["TR", StockTransfer.documentType],
  ["ADJ", StockAdjustment.documentType],
  ["ST", Stocktake.documentType],
  ["SH", Shipment.documentType],
  ["J", Journal.documentType],
];

/** Runs a case as Ana, for a new company. */
export const inCompany = Sales.inCompanyWith(numbered);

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
  locationId: Predicate.isString(where) ? defaults[where] : where.id,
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

  return Array.sort(
    Array.map(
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

  return Array.sort(
    Array.map(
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

  return Option.match(Array.head(lines), {
    onNone: () => "none",
    onSome: ({ quantity: held, value }) =>
      `${amountOf({ amount: held })} worth ${amountOf({ amount: value })}`,
  });
});

/** The value in an option that a case is sure of. */
export const some = <A>(option: Option.Option<A>): A =>
  Option.getOrElse(option, () => expect.unreachable("There is nothing there"));
