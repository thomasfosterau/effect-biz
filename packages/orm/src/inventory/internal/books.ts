/**
 * What every change of stock is made with: a book of the levels, lots, costs
 * and reservations that one unit of work touches. The caller opens the
 * transaction, posts moves and sets stock aside in the book, and commits it
 * once. The checks are of what is stored in the end, so what is moved in and
 * out again in between does not matter.
 */

import { productsAs, unitsAs } from "../../catalogue/internal/reading.js";
import { inventoryLookUp } from "./lookUp.js";
import { shelfFor } from "./shelf.js";
import { InventoryStores } from "./stores.js";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import { productsOf, unitsIn } from "../../catalogue/internal/reads.js";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as AllocationStrategy from "@thomasfosterau/effect-biz/inventory/AllocationStrategy";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
import * as LotEvent from "@thomasfosterau/effect-biz/inventory/LotEvent";
import { Costing, violation } from "@thomasfosterau/effect-biz/inventory/ProviderInternal";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as ReservationEvent from "@thomasfosterau/effect-biz/inventory/ReservationEvent";
import * as Settings from "@thomasfosterau/effect-biz/inventory/Settings";
import * as StockCost from "@thomasfosterau/effect-biz/inventory/StockCost";
import * as StockEvent from "@thomasfosterau/effect-biz/inventory/StockEvent";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as ValuationEntry from "@thomasfosterau/effect-biz/inventory/ValuationEntry";
import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
import type * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as Money from "@thomasfosterau/effect-biz/Money";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  refuseIf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Ref from "effect/Ref";

/** Something to move, as the module's own documents ask for it. */
export interface Line extends Omit<StockMove.Line, "kind"> {
  /** Why it moves, where the lines of a posting differ. */
  readonly kind?: StockMove.Kind;
  /** How much of it was set aside where it is, in the base unit. */
  readonly reserved?: BigDecimal.BigDecimal;
  /** The move it takes back. */
  readonly reversesId?: StockMove.MoveId;
  /** What one of the base unit is worth, in the base currency, in place of `unitCost`. */
  readonly baseCost?: BigDecimal.BigDecimal;
  /** What it is worth in all, and when it came in, for stock that was there from the start. */
  readonly opening?: Pick<Costing.Opening, "value" | "receivedAt">;
}

/** Moves to post together. */
type Post = Omit<StockMove.PostInput, "companyId" | "lines" | "kind"> & {
  /** Why they move. */
  readonly kind: StockMove.Kind;
  /** When they moved: now unless given. */
  readonly postedAt?: DateTime.Utc;
  /** What moves. */
  readonly lines: ReadonlyArray<Line>;
};

/** How a book is committed. */
export interface CommitOptions {
  /** Whether stock that is set aside may go all the same, as when it was never there. */
  readonly isForced?: boolean;
}

/** A command's input that does not say what it must. */
export const invalid = (path: ReadonlyArray<string>, message: string) =>
  new BizError.ValidationError({ issues: [new BizError.Issue({ path, message })] });

/** Every row that a query matches, as one the module itself wrote. */
export const rowsOf = <A, R>(
  read: Parameters<typeof everyPage<A, BizError.ValidationError | BizError.Unavailable, R>>[0],
) => everyPage(read).pipe(Effect.catchTag("ValidationError", Effect.die));

const dependencies = Effect.all(
  {
    companies: Company.CompanyRepository,
    products: productsAs(inventoryLookUp),
    units: unitsAs(inventoryLookUp),
    warehouses: InventoryStores.from("warehouses"),
    locations: InventoryStores.from("locations"),
    settings: InventoryStores.from("settings"),
    lots: InventoryStores.from("lots"),
    levels: InventoryStores.from("levels"),
    moves: InventoryStores.from("moves"),
    costs: InventoryStores.from("costs"),
    entries: InventoryStores.from("entries"),
    reservations: InventoryStores.from("reservations"),
    rates: ExchangeRate.ExchangeRates,
    recorder: EventRecorder.EventRecorder,
    ids: Id.IdGenerator,
    strategy: AllocationStrategy.AllocationStrategy,
    unitOfWork: UnitOfWork.UnitOfWork,
  },
  { concurrency: 1 },
);

type Dependencies = Effect.Success<typeof dependencies>;

/** What the company says of its stock; what is refused when it has said nothing. */
const rulesIn = (settings: InventoryStores["Service"]["settings"], companyId: Tenancy.CompanyId) =>
  Effect.map(
    rowsOf((page) => settings.find({ eq: { companyId } }, page)),
    (rows): Settings.Rules => Option.getOrElse(Array.head(rows), () => Settings.unset),
  );

/** How amounts of the company's money are rounded. */
const moneyRounding = ({ rounding, baseCurrency }: Company.Company): Costing.Round => {
  const policy = new Rounding.RoundingPolicy({
    mode: rounding.mode,
    scale: Currency.minorUnits(baseCurrency),
  });
  return (value) => Rounding.round(value, policy);
};

/** What becomes of the one thing with a serial number, by where it went. */
const whereaboutsAt = (to: StockRecord.Place): Lot.Whereabouts =>
  StockRecord.isLocation(to)
    ? {
        status: "in-stock",
        warehouseId: Option.some(to.warehouseId),
        locationId: Option.some(to.locationId),
      }
    : {
        status: (
          {
            supplier: "returned",
            customer: "shipped",
            adjustment: "removed",
            production: "consumed",
          } as const
        )[to.outside],
        warehouseId: Option.none(),
        locationId: Option.none(),
      };

/** Where a reservation is in its life, by what is left of it. */
const statusOf = ({
  quantity,
  fulfilled,
}: Pick<Reservation.Reservation, "quantity" | "fulfilled">): Reservation.Status => {
  if (BigDecimal.isGreaterThanOrEqualTo(fulfilled, quantity)) {
    return BigDecimal.isZero(fulfilled) ? "released" : "fulfilled";
  }
  return BigDecimal.isZero(fulfilled) ? "active" : "partially-fulfilled";
};

const makeBook = Effect.fnUntraced(function* (deps: Dependencies, companyId: Tenancy.CompanyId) {
  const { recorder, strategy } = deps;
  const generate = <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, deps.ids);

  const company = yield* deps.companies.get(companyId);
  const rules = yield* rulesIn(deps.settings, companyId);
  const units = yield* unitsIn(deps.units);
  const today = yield* todayAt(company);
  const round = moneyRounding(company);
  const { baseCurrency } = company;

  const levels = yield* shelfFor(documents(StockLevel.ENTITY, deps.levels, recorder));
  const lots = yield* shelfFor(documents(Lot.ENTITY, deps.lots, recorder));
  const costs = yield* shelfFor(documents(StockCost.ENTITY, deps.costs, recorder));
  const reservations = yield* shelfFor(documents(Reservation.ENTITY, deps.reservations, recorder));
  const known = yield* Ref.make(HashMap.empty<Product.VariantId, Product.Product>());
  const buildings = yield* Ref.make(HashMap.empty<Location.WarehouseId, Warehouse.Warehouse>());
  const places = yield* Ref.make(HashMap.empty<Location.LocationId, Location.Location>());

  /** The products of some variants, each of which is kept in stock. */
  const productsFor = Effect.fnUntraced(function* (variantIds: ReadonlyArray<Product.VariantId>) {
    const before = yield* Ref.get(known);
    const missing = Array.filter(Array.dedupe(variantIds), (id) => !HashMap.has(before, id));
    const found = yield* productsOf(deps.products, missing);
    yield* Effect.forEach(
      missing,
      Effect.fnUntraced(function* (variantId) {
        const product = yield* Effect.fromOption(HashMap.get(found, variantId), () =>
          violation("unknown-variant", "There is no such variant", { variantId }),
        );
        yield* refuseIf(product.kind !== "stocked", () =>
          violation("not-stocked", "It is not kept in stock", { variantId }),
        );
      }),
      { concurrency: 1, discard: true },
    );
    return yield* Ref.updateAndGet(known, (all) => HashMap.union(all, found));
  });

  const productOf = (variantId: Product.VariantId) =>
    Effect.flatMap(productsFor([variantId]), (all) =>
      Effect.orDie(Effect.fromOption(HashMap.get(all, variantId))),
    );

  /** A quantity in the base unit of what it is of. */
  const inBase = (product: Product.Product, quantity: Quantity.Quantity) =>
    Effect.fromResult(Unit.convert(units, quantity, product.baseUnit, { packaging: product }));

  /** Locations by id, archived ones too. */
  const locationsOf = Effect.fnUntraced(function* (ids: ReadonlyArray<Location.LocationId>) {
    const before = yield* Ref.get(places);
    const missing = Array.filter(Array.dedupe(ids), (id) => !HashMap.has(before, id));
    if (!Array.isReadonlyArrayNonEmpty(missing)) return before;
    const found = yield* deps.locations.getMany(missing);
    return yield* Ref.updateAndGet(places, (all) =>
      Array.reduce(found, all, (taken, each) => HashMap.set(taken, each.id, each)),
    );
  });

  /** The warehouse, which stock may go to. */
  const warehouseOf = Effect.fnUntraced(function* (warehouseId: Location.WarehouseId) {
    const before = HashMap.get(yield* Ref.get(buildings), warehouseId);
    if (Option.isSome(before)) return before.value;
    const warehouse = yield* Effect.fromOption(
      Array.findFirst(
        yield* deps.warehouses.getMany([warehouseId]),
        (each) => each.companyId === companyId,
      ),
      () => violation("unknown-warehouse", "The company has no such warehouse", { warehouseId }),
    );
    if (Audit.isArchived(warehouse)) {
      return yield* violation("warehouse-archived", "Nothing goes to an archived warehouse", {
        warehouseId,
      });
    }
    yield* Ref.update(buildings, HashMap.set(warehouseId, warehouse));

    return warehouse;
  });

  /** Refuses an end of a move that is no location, or that nothing goes to any more. */
  const checkPlace = Effect.fnUntraced(function* (
    place: StockRecord.Place,
    isDestination: boolean,
  ) {
    if (!StockRecord.isLocation(place)) return;
    const { locationId } = place;
    const location = yield* Effect.fromOption(
      Option.filter(
        HashMap.get(yield* locationsOf([locationId]), locationId),
        (each) => each.companyId === companyId && each.warehouseId === place.warehouseId,
      ),
      () => violation("unknown-location", "The warehouse has no such location", { locationId }),
    );
    if (!isDestination) return;
    yield* warehouseOf(place.warehouseId);
    yield* refuseIf(Audit.isArchived(location), () =>
      violation("location-archived", "Nothing goes to an archived location", { locationId }),
    );
    yield* refuseIf(!location.isStorable, () =>
      violation("location-not-storable", "Stock is not put there", { locationId }),
    );
  });

  /** Takes in hand the levels that some moves touch, empty ones too. */
  const takeLevels = Effect.fnUntraced(function* (
    variantIds: ReadonlyArray<Product.VariantId>,
    locationIds: ReadonlyArray<Location.LocationId>,
    lotIds: ReadonlyArray<Lot.LotId>,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(locationIds)) return;
    const all = yield* Ref.get(known);
    const isTracked = (id: Product.VariantId) =>
      Option.exists(HashMap.get(all, id), ({ tracking }) => tracking.mode !== "none");
    const [tracked, plain] = [
      Array.filter(variantIds, isTracked),
      Array.filter(variantIds, (id) => !isTracked(id)),
    ];
    const read = (
      ids: ReadonlyArray<Product.VariantId>,
      more: { lotIds?: ReadonlyArray<string> },
    ) =>
      Array.isReadonlyArrayNonEmpty(ids)
        ? Effect.flatMap(
            rowsOf((page) =>
              deps.levels.find(
                { eq: { companyId }, in: { variantId: ids, locationId: locationIds }, ...more },
                page,
              ),
            ),
            levels.take,
          )
        : Effect.void;
    yield* read(plain, {});
    yield* read(tracked, { lotIds });
  });

  /** Takes in hand what a warehouse has of some variants. */
  const takeStock = (
    warehouseId: Location.WarehouseId,
    variantIds: ReadonlyArray<Product.VariantId>,
  ) =>
    Effect.flatMap(
      rowsOf((page) =>
        deps.levels.find(
          { eq: { companyId, warehouseId, isEmpty: false }, in: { variantId: variantIds } },
          page,
        ),
      ),
      levels.take,
    );

  /** A level in hand, or an empty one. */
  const levelAt = Effect.fnUntraced(function* (
    { warehouseId, locationId }: Pick<StockLevel.StockLevel, "warehouseId" | "locationId">,
    { variantId, lotId, unit }: Pick<StockLevel.StockLevel, "variantId" | "lotId" | "unit">,
  ) {
    const found = Array.findFirst(
      yield* levels.all,
      (each) =>
        each.locationId === locationId &&
        each.variantId === variantId &&
        Equal.equals(each.lotId, lotId),
    );

    if (Option.isSome(found)) return found.value;
    return new StockLevel.StockLevel({
      id: yield* generate(StockLevel.LevelId),
      companyId,
      warehouseId,
      locationId,
      variantId,
      lotId,
      unit,
      onHand: Decimal.zero,
      reserved: Decimal.zero,
      isEmpty: true,
      countedAt: Option.none(),
      audit: yield* Audit.created,
    });
  });

  /** Changes a level by what comes, what goes, and what is set aside. */
  const shift = (
    level: StockLevel.StockLevel,
    by: { readonly onHand?: BigDecimal.BigDecimal; readonly reserved?: BigDecimal.BigDecimal },
  ) => {
    const onHand = BigDecimal.sum(level.onHand, by.onHand ?? Decimal.zero);
    const reserved = BigDecimal.sum(level.reserved, by.reserved ?? Decimal.zero);
    return levels.put(
      new StockLevel.StockLevel({
        ...fieldsOf(level),
        onHand,
        reserved,
        isEmpty: BigDecimal.isZero(onHand) && BigDecimal.isZero(reserved),
      }),
    );
  };

  /** The lot that a line names, registered with it when it is new and comes from outside. */
  const lotFor = Effect.fnUntraced(function* (
    line: Pick<Line, "variantId" | "lotId" | "lot">,
    { tracking }: Product.Product,
    index: number,
    isArriving: boolean,
  ) {
    const { variantId, lotId, lot } = line;
    const at = ["lines", String(index), "lot"];
    if (tracking.mode === "none") {
      return lotId === undefined && lot === undefined
        ? Option.none<Lot.Lot>()
        : yield* invalid(at, "Its stock is not told apart by lot");
    }
    if (lotId !== undefined) {
      yield* Effect.when(
        Effect.flatMap(deps.lots.getMany([lotId]), lots.take),
        Effect.map(lots.get(lotId), Option.isNone),
      );
      return Option.some(
        yield* Effect.fromOption(
          Option.filter(yield* lots.get(lotId), (each) => each.variantId === variantId),
          () => violation("unknown-lot", "The variant has no such lot", { variantId, lotId }),
        ),
      );
    }
    if (lot === undefined) {
      return yield* invalid(
        at,
        tracking.mode === "serial" ? "Say its serial number" : "Say which lot it is of",
      );
    }
    const isIt = (each: Lot.Lot) => each.variantId === variantId && each.code === lot.code;
    if (Option.isNone(Array.findFirst(yield* lots.all, isIt))) {
      yield* lots.take(
        yield* rowsOf((page) =>
          deps.lots.find({ eq: { companyId, variantId, code: lot.code } }, page),
        ),
      );
    }
    const found = Array.findFirst(yield* lots.all, isIt);
    if (Option.isSome(found)) return found;
    if (!isArriving) {
      return yield* violation("unknown-lot", "The variant has no such lot", {
        variantId,
        code: lot.code,
      });
    }

    return Option.some(yield* register(variantId, tracking, lot, at));
  });

  /** Registers a new lot. */
  const register = Effect.fnUntraced(function* (
    variantId: Product.VariantId,
    tracking: Product.Tracking,
    named: Lot.Named,
    at: ReadonlyArray<string>,
  ) {
    if (tracking.hasExpiry && named.expiresOn === undefined) {
      return yield* invalid([...at, "expiresOn"], "Say when it expires");
    }
    const lot = new Lot.Lot({
      id: yield* generate(Lot.LotId),
      companyId,
      variantId,
      kind: tracking.mode === "serial" ? "serial" : "lot",
      code: named.code,
      manufacturedOn: Option.fromUndefinedOr(named.manufacturedOn),
      expiresOn: Option.fromUndefinedOr(named.expiresOn),
      supplierReference: Option.fromUndefinedOr(named.supplierReference),
      whereabouts: Option.none(),
      audit: yield* Audit.created,
    });
    yield* lots.put(lot, [happened(LotEvent.Registered, LotEvent.payloadOf(lot))]);

    return lot;
  });

  /** Whether a lot is past its last day. */
  const isExpired = ({ expiresOn }: Lot.Lot) => Option.exists(expiresOn, (on) => on < today);

  /** Moves the one thing with a serial number, which is in one place at a time. */
  const relocate = Effect.fnUntraced(function* (
    lot: Lot.Lot,
    quantity: BigDecimal.BigDecimal,
    { from, to }: Pick<Line, "from" | "to">,
  ) {
    if (lot.kind !== "serial") return;
    const details = { lotId: lot.id };
    yield* refuseIf(!BigDecimal.equals(quantity, Decimal.one), () =>
      violation("serial-quantity", "There is one of each serial number", details),
    );
    const isIn = Option.exists(lot.whereabouts, ({ status }) => status === "in-stock");
    const isThere = StockRecord.isLocation(from)
      ? Option.exists(lot.whereabouts, ({ locationId }) =>
          Option.contains(locationId, from.locationId),
        )
      : !isIn;
    yield* refuseIf(!isThere, () =>
      violation("serial-elsewhere", "That serial number is somewhere else", details),
    );
    yield* lots.put(new Lot.Lot({ ...fieldsOf(lot), whereabouts: Option.some(whereaboutsAt(to)) }));
  });

  /** What one of the base unit cost, in the base currency, when the line says. */
  const costOf = Effect.fnUntraced(function* (
    { unitCost, baseCost, quantity }: Line,
    amount: BigDecimal.BigDecimal,
  ) {
    if (baseCost !== undefined) return Option.some(baseCost);
    if (unitCost === undefined) return Option.none<BigDecimal.BigDecimal>();
    const rate = yield* deps.rates.rate({ from: unitCost.currency, to: baseCurrency, on: today });
    const all = yield* Effect.fromResult(
      ExchangeRate.convert(
        Money.multiply(unitCost, quantity.amount),
        rate,
        Costing.unitCostRounding,
      ),
    );

    return Decimal.divide(all.amount, amount, Costing.unitCostRounding);
  });

  /** Takes in hand what the stock of some variants is worth. */
  const takeCosts = (variantIds: ReadonlyArray<Product.VariantId>) =>
    Array.isReadonlyArrayNonEmpty(variantIds)
      ? Effect.flatMap(
          rowsOf((page) =>
            deps.costs.find({ eq: { companyId }, in: { variantId: variantIds } }, page),
          ),
          costs.take,
        )
      : Effect.void;

  /** What the stock of a variant is worth; nothing yet for one that never moved. */
  const costFor = Effect.fnUntraced(function* (
    product: Product.Product,
    variantId: Product.VariantId,
  ) {
    const found = Array.findFirst(yield* costs.all, (each) => each.variantId === variantId);
    if (Option.isSome(found)) return found.value;
    const method = yield* Effect.fromOption(Settings.methodFor(rules, product.categoryId), () =>
      violation(
        "valuation-method-unset",
        "The company has not chosen how its stock is valued, so nothing that changes what it is worth can be posted",
        { companyId },
      ),
    );

    return new StockCost.StockCost({
      ...Costing.nothing(method),
      id: yield* generate(StockCost.CostId),
      companyId,
      variantId,
      currency: baseCurrency,
      unit: product.baseUnit,
      audit: yield* Audit.created,
    });
  });

  /** What an entry says besides what it is of. */
  const enter = Effect.fnUntraced(function* (
    cost: StockCost.StockCost,
    product: Product.Product,
    postedAt: DateTime.Utc,
    entry: Pick<ValuationEntry.ValuationEntry, "kind" | "moveId" | "moveKind" | "source"> & {
      readonly quantity: BigDecimal.BigDecimal;
      readonly total: BigDecimal.BigDecimal;
      readonly variance?: BigDecimal.BigDecimal;
      readonly isProvisional?: boolean;
    },
  ) {
    const { quantity, total, variance = Decimal.zero, isProvisional = false, ...rest } = entry;
    const row = new ValuationEntry.ValuationEntry({
      ...rest,
      id: yield* generate(ValuationEntry.EntryId),
      companyId,
      variantId: cost.variantId,
      method: cost.method,
      quantity,
      unitCost: Money.make(
        BigDecimal.abs(
          Option.getOrElse(
            Decimal.divide(total, quantity, Costing.unitCostRounding),
            () => Decimal.zero,
          ),
        ),
        baseCurrency,
      ),
      total: Money.make(total, baseCurrency),
      variance: Money.make(variance, baseCurrency),
      isProvisional,
      accountCategory: product.accountCategory,
      postedAt,
      audit: yield* Audit.created,
    });
    yield* deps.entries.insert(row).pipe(Effect.catchTag("AlreadyExists", Effect.die));

    return row;
  });

  /** Records the entries of one posting, in one event. */
  const announce = (
    id: string,
    source: Option.Option<StockRecord.Source>,
    entries: ReadonlyArray<ValuationEntry.ValuationEntry>,
  ) =>
    Array.isReadonlyArrayNonEmpty(entries)
      ? recorder.record(
          ValuationEvent.Posted.of({
            aggregate: { kind: ValuationEvent.AGGREGATE, id, version: 1 },
            payload: { companyId, source, entries: Array.map(entries, ValuationEvent.entryOf) },
          }),
        )
      : Effect.void;

  /** Values a move that crosses the edge of the company's warehouses. */
  const value = Effect.fnUntraced(function* (
    move: StockMove.StockMove,
    product: Product.Product,
    unitCost: Option.Option<BigDecimal.BigDecimal>,
    opening: Line["opening"],
  ) {
    const isArriving = !StockRecord.isLocation(move.from);
    if (isArriving !== StockRecord.isLocation(move.to)) return [];
    const cost = yield* costFor(product, move.variantId);
    const { amount } = move.quantity;
    const about = {
      moveId: Option.some(move.id),
      moveKind: Option.some(move.kind),
      source: move.source,
    };
    if (!isArriving) {
      const issued = yield* Effect.fromResult(Costing.issue(cost, amount, round));
      yield* costs.put(new StockCost.StockCost({ ...fieldsOf(cost), ...issued.state }));
      return [
        yield* enter(cost, product, move.postedAt, {
          ...about,
          kind: "out",
          quantity: BigDecimal.negate(amount),
          total: BigDecimal.negate(issued.value),
          isProvisional: issued.isProvisional,
        }),
      ];
    }
    const arrival = { moveId: Option.some(move.id), quantity: amount };
    const received = yield* Effect.fromResult(
      opening === undefined
        ? Costing.receive(cost, { ...arrival, receivedAt: move.postedAt, unitCost }, round)
        : Costing.open(cost, { ...arrival, ...opening }, round),
    );
    yield* costs.put(new StockCost.StockCost({ ...fieldsOf(cost), ...received.state }));
    const arrived = yield* enter(cost, product, move.postedAt, {
      ...about,
      kind: "in",
      quantity: amount,
      total: received.value,
      variance: received.variance,
    });

    return BigDecimal.isZero(received.trueUp)
      ? [arrived]
      : [
          arrived,
          yield* enter(cost, product, move.postedAt, {
            ...about,
            kind: "true-up",
            quantity: Decimal.zero,
            total: received.trueUp,
          }),
        ];
  });

  /** Posts moves, and gives what they did to what stock is worth too. */
  const postValued = Effect.fnUntraced(function* ({ kind, source, reason, lines, ...at }: Post) {
    const variantIds = Array.dedupe(Array.map(lines, ({ variantId }) => variantId));
    yield* productsFor(variantIds);
    const inside = Array.dedupe(
      Array.flatMap(lines, ({ from, to }) =>
        Array.flatMap([from, to], (place) =>
          StockRecord.isLocation(place) ? [place.locationId] : [],
        ),
      ),
    );
    yield* locationsOf(inside);
    const resolved = yield* Effect.forEach(
      lines,
      Effect.fnUntraced(function* (line, index) {
        const { from, to } = line;
        if (Equal.equals(from, to)) {
          return yield* invalid(["lines", String(index), "to"], "It is there already");
        }
        if (!StockRecord.isLocation(from) && !StockRecord.isLocation(to)) {
          return yield* invalid(["lines", String(index), "to"], "Neither end is a location");
        }
        yield* checkPlace(from, false);
        yield* checkPlace(to, true);
        const product = yield* productOf(line.variantId);
        const lot = yield* lotFor(line, product, index, !StockRecord.isLocation(from));
        const quantity = yield* inBase(product, line.quantity);
        if (
          rules.expiredStock === "refuse" &&
          !StockRecord.isLocation(to) &&
          to.outside === "customer" &&
          Option.exists(lot, isExpired)
        ) {
          return yield* violation("lot-expired", "An expired lot is not to be shipped", {
            variantId: line.variantId,
          });
        }

        return { line, product, lot, quantity };
      }),
      { concurrency: 1 },
    );
    yield* takeLevels(
      variantIds,
      inside,
      Array.flatMap(resolved, ({ lot }) => Option.toArray(Option.map(lot, ({ id }) => id))),
    );
    yield* takeCosts(variantIds);
    const postingId = yield* generate(StockMove.PostingId);
    const postedAt = at.postedAt ?? (yield* DateTime.now);
    const posted = yield* Effect.forEach(
      resolved,
      Effect.fnUntraced(function* ({ line, product, lot, quantity }) {
        const { variantId, from, to, reserved = Decimal.zero } = line;
        const lotId = Option.map(lot, ({ id }) => id);
        const what = { variantId, lotId, unit: product.baseUnit };
        if (Option.isSome(lot)) {
          // Another line may have moved it since it was read.
          const current = Option.getOrElse(yield* lots.get(lot.value.id), () => lot.value);
          yield* relocate(current, quantity.amount, line);
        }
        if (StockRecord.isLocation(from)) {
          yield* shift(yield* levelAt(from, what), {
            onHand: BigDecimal.negate(quantity.amount),
            reserved: BigDecimal.negate(reserved),
          });
        }
        if (StockRecord.isLocation(to)) {
          yield* shift(yield* levelAt(to, what), { onHand: quantity.amount });
        }
        const move = new StockMove.StockMove({
          id: yield* generate(StockMove.MoveId),
          companyId,
          postingId,
          kind: line.kind ?? kind,
          variantId,
          lotId,
          quantity,
          entered: line.quantity,
          from,
          to,
          source: Option.map(Option.fromUndefinedOr(source), (each) =>
            line.sourceLineId === undefined ? each : { ...each, lineId: line.sourceLineId },
          ),
          reason: Option.fromUndefinedOr(reason),
          dimensions: DimensionSet.optional(line.dimensions),
          reversesId: Option.fromUndefinedOr(line.reversesId),
          postedAt,
          audit: yield* Audit.created,
        });
        yield* deps.moves.insert(move).pipe(Effect.catchTag("AlreadyExists", Effect.die));
        const entries = yield* value(
          move,
          product,
          yield* costOf(line, quantity.amount),
          line.opening,
        );

        return { move, entries };
      }),
      { concurrency: 1 },
    );
    const moves = Array.map(posted, ({ move }) => move);
    const touched = yield* levels.all;
    yield* recorder.record(
      StockEvent.Posted.of({
        aggregate: { kind: StockEvent.AGGREGATE, id: postingId, version: 1 },
        payload: {
          postingId,
          companyId,
          kind,
          source: Option.fromUndefinedOr(source),
          moves: Array.map(moves, (move) => ({
            moveId: move.id,
            variantId: move.variantId,
            lotId: move.lotId,
            quantity: move.quantity.amount,
            from: move.from,
            to: move.to,
          })),
          negative: Array.map(
            Array.filter(
              touched,
              ({ onHand, variantId, locationId }) =>
                BigDecimal.isNegative(onHand) &&
                Array.contains(variantIds, variantId) &&
                Array.contains(inside, locationId),
            ),
            ({ variantId, locationId, onHand }) => ({ variantId, locationId, onHand }),
          ),
        },
      }),
    );
    const entries = Array.flatMap(posted, (each) => each.entries);
    yield* announce(postingId, Option.fromUndefinedOr(source), entries);

    return { id: postingId, moves, entries };
  });

  const post = (input: Post) =>
    Effect.map(postValued(input), ({ id, moves }): StockMove.Posting => ({ id, moves }));

  /** Takes in hand the reservations of a warehouse that have something still to leave. */
  const takeOpen = (
    warehouseId: Location.WarehouseId,
    variantIds: ReadonlyArray<Product.VariantId>,
  ) =>
    Effect.flatMap(
      rowsOf((page) =>
        deps.reservations.find(
          {
            eq: { companyId, warehouseId },
            in: { variantId: variantIds, status: ["active", "partially-fulfilled"] },
          },
          page,
        ),
      ),
      reservations.take,
    );

  /** Changes a reservation, and says so when what it needs or has is different. */
  const promise = (
    current: Reservation.Reservation,
    change: Partial<
      Pick<
        Reservation.Reservation,
        | "warehouseId"
        | "lotId"
        | "locationId"
        | "requestedOn"
        | "priority"
        | "recipient"
        | "shipsComplete"
        | "dimensions"
        | "quantity"
        | "fulfilled"
        | "allocations"
      >
    > & { readonly isReleased?: boolean },
  ) => {
    const { isReleased = false, ...fields } = change;
    const changed = { ...fieldsOf(current), ...fields };
    const status = isReleased && statusOf(changed) !== "fulfilled" ? "released" : statusOf(changed);
    const next = new Reservation.Reservation({
      ...changed,
      status,
      isShort:
        (status === "active" || status === "partially-fulfilled") &&
        BigDecimal.isPositive(Reservation.backorderedOf(changed)),
    });
    const left = BigDecimal.subtract(next.fulfilled, current.fulfilled);
    // What left was set aside, so only the rest is given up or gained.
    const by = BigDecimal.sum(
      BigDecimal.subtract(Reservation.reservedOf(next), Reservation.reservedOf(current)),
      BigDecimal.min(left, Reservation.reservedOf(current)),
    );
    const about = ReservationEvent.payloadOf(next);
    const isOther =
      !BigDecimal.isZero(by) ||
      (BigDecimal.isZero(left) &&
        (!BigDecimal.equals(next.quantity, current.quantity) || next.status !== current.status));
    return Effect.as(
      reservations.put(next, [
        ...(BigDecimal.isZero(left)
          ? []
          : [happened(ReservationEvent.Fulfilled, { ...about, left })]),
        ...(isOther ? [happened(ReservationEvent.Changed, { ...about, by })] : []),
      ]),
      next,
    );
  };

  /** Gives up some of what is set aside for a reservation, its last allocations first. */
  const giveUp = Effect.fnUntraced(function* (
    current: Reservation.Reservation,
    amount: BigDecimal.BigDecimal,
    isIt: (allocation: Reservation.Allocation) => boolean = () => true,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(current.allocations) || BigDecimal.isZero(amount)) {
      return current.allocations;
    }
    const product = yield* productOf(current.variantId);
    yield* takeStock(current.warehouseId, [current.variantId]);
    const kept = yield* Effect.reduce(
      Array.reverse(current.allocations),
      () => ({ rest: amount, allocations: Array.empty<Reservation.Allocation>() }),
      Effect.fnUntraced(function* (taken, allocation) {
        const part = isIt(allocation)
          ? BigDecimal.min(allocation.quantity, taken.rest)
          : Decimal.zero;
        if (BigDecimal.isZero(part)) {
          return { ...taken, allocations: [allocation, ...taken.allocations] };
        }
        yield* shift(
          yield* levelAt(
            { warehouseId: current.warehouseId, locationId: allocation.locationId },
            { variantId: current.variantId, lotId: allocation.lotId, unit: product.baseUnit },
          ),
          { reserved: BigDecimal.negate(part) },
        );

        const quantity = BigDecimal.subtract(allocation.quantity, part);
        return {
          rest: BigDecimal.subtract(taken.rest, part),
          allocations: BigDecimal.isZero(quantity)
            ? taken.allocations
            : [{ ...allocation, quantity }, ...taken.allocations],
        };
      }),
    );

    return kept.allocations;
  });

  /** Gives up what was set aside of stock that is not there after all, the last served first. */
  const trim = Effect.fnUntraced(function* (level: StockLevel.StockLevel) {
    yield* takeOpen(level.warehouseId, [level.variantId]);
    const isIt = ({ locationId, lotId }: Reservation.Allocation) =>
      locationId === level.locationId && Equal.equals(lotId, level.lotId);
    const holders = Array.sort(
      Array.filter(
        yield* reservations.all,
        (each) => each.variantId === level.variantId && Array.some(each.allocations, isIt),
      ),
      O.flip(strategy.demand),
    );
    yield* Effect.forEach(
      holders,
      Effect.fnUntraced(function* (holder) {
        const current = yield* levelAt(level, level);
        const excess = BigDecimal.subtract(
          current.reserved,
          BigDecimal.max(current.onHand, Decimal.zero),
        );
        if (!BigDecimal.isPositive(excess)) return;
        yield* promise(holder, { allocations: yield* giveUp(holder, excess, isIt) });
      }),
      { concurrency: 1, discard: true },
    );
  });

  /** Checks what the levels come to, and writes all that changed. */
  const commit = Effect.fnUntraced(function* ({ isForced = false }: CommitOptions = {}) {
    yield* Effect.forEach(
      yield* levels.all,
      Effect.fnUntraced(function* (level) {
        const { onHand, reserved, variantId, locationId } = level;
        const isNegative = BigDecimal.isNegative(onHand);
        const details = { variantId, locationId };
        yield* refuseIf(
          isNegative && (rules.negativeStock === "refuse" || (yield* isSerial(level))),
          () => violation("insufficient-stock", "There is not that much there", details),
        );
        if (BigDecimal.isLessThanOrEqualTo(reserved, BigDecimal.max(onHand, Decimal.zero))) return;
        yield* refuseIf(!isForced && rules.negativeStock === "refuse", () =>
          violation("stock-reserved", "What is there is set aside", details),
        );
        yield* trim(level);
      }),
      { concurrency: 1, discard: true },
    );
    yield* lots.write;
    yield* levels.write;
    yield* costs.write;
    yield* reservations.write;
  });

  const isSerial = ({ lotId }: StockLevel.StockLevel) =>
    Option.match(lotId, {
      onNone: () => Effect.succeed(false),
      onSome: (id) =>
        Effect.map(lots.get(id), (lot) => Option.exists(lot, ({ kind }) => kind === "serial")),
    });

  return {
    company,
    rules,
    today,
    round,
    generate,
    productsFor,
    productOf,
    inBase,
    warehouseOf,
    locationsOf,
    checkPlace,
    levels,
    lots,
    costs,
    reservations,
    takeStock,
    takeCosts,
    takeOpen,
    costFor,
    levelAt,
    shift,
    register,
    lotFor,
    isExpired,
    enter,
    announce,
    post,
    postValued,
    promise,
    giveUp,
    commit,
  };
});

/** What one unit of work changes stock with. */
export type Book = Effect.Success<ReturnType<typeof makeBook>>;

/** Opens books, with what the module's services and subscribers share. */
export const bookkeeping = Effect.map(dependencies, (deps) => {
  /** A new book; the caller has opened the transaction. */
  const open = (companyId: Tenancy.CompanyId) => makeBook(deps, companyId);
  return {
    ...deps,
    open,
    /**
     * Changes a company's stock in one unit of work, and gives what `read`
     * makes of the change once it is written.
     */
    change: <A, E, R, B>(
      companyId: Tenancy.CompanyId,
      decide: (book: Book) => Effect.Effect<A, E, R>,
      read: (book: Book, result: A) => Effect.Effect<B>,
      options?: CommitOptions,
    ) =>
      UnitOfWork.within(
        deps.unitOfWork,
        Effect.gen(function* () {
          const book = yield* open(companyId);
          const result = yield* decide(book);
          yield* book.commit(options);
          return yield* read(book, result);
        }),
      ).pipe(Tenancy.withCompany(companyId)),
  };
});

/** What opens books. */
export type Books = Effect.Success<typeof bookkeeping>;
