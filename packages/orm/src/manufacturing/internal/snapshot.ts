/** Reads all that bears on the plan of a warehouse. */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import type * as Forecast from "@thomasfosterau/effect-biz/manufacturing/Forecast";
import {
  Applying,
  type Planned,
  RoutingRules,
  Rules,
} from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import { dateAt, everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { productsOf, unitsIn } from "../../catalogue/internal/reads.js";
import { productsAs, termsAs, unitsAs } from "../../catalogue/internal/reading.js";
import { asPlanner, planningLookUp } from "./planLookUp.js";
import { planStores } from "./planStores.js";
import { reading } from "./revisions.js";
import { billStore, routingStore, workCentreStore, workOrderStore } from "./stores.js";

const isFirm = Applying.isFirm(Planning.NAME);

const dependencies = Effect.all(
  {
    bills: billStore,
    routings: routingStore,
    centres: workCentreStore,
    orders: workOrderStore,
    planned: planStores,
    products: productsAs(planningLookUp),
    units: unitsAs(planningLookUp),
    terms: termsAs(planningLookUp),
    stock: Stock.Stock,
    reservations: Reservations.Reservations,
    arrivals: Arrivals.Arrivals,
    rules: ReplenishmentRules.ReplenishmentRules,
  },
  { concurrency: 1 },
);

/** Reads every page of something, by nothing that a caller wrote. */
const every = <A, E extends { readonly _tag: string }, R>(
  read: (request: Page.Request) => Effect.Effect<Page.Page<A>, E | BizError.ValidationError, R>,
) => everyPage(read).pipe(Effect.catchTag("ValidationError", Effect.die));

/** What is planned: a warehouse, on a day. */
interface Asked {
  readonly company: Company.Company;
  readonly warehouseId: Location.WarehouseId;
  readonly today: CalendarDate.CalendarDate;
}

const variantsOf = (items: ReadonlyArray<{ readonly variantId: Product.VariantId }>) =>
  Array.map(items, ({ variantId }) => variantId);

const readerOf = ({
  bills,
  routings,
  centres,
  orders,
  planned: { forecasts, lotSizes },
  products,
  units,
  terms,
  stock,
  reservations,
  arrivals,
  rules,
}: Effect.Success<typeof dependencies>) => {
  const { activeOf: activeBills } = reading(BillOfMaterials.ENTITY, bills);
  const { activeOf: activeRoutings } = reading(Routing.ENTITY, routings);

  /** The active bills of some variants and of all that goes into them, by a read for each level. */
  const billsBeneath = (
    companyId: Tenancy.CompanyId,
    variantIds: ReadonlyArray<Product.VariantId>,
    found: ReadonlyArray<BillOfMaterials.BillOfMaterials>,
    seen: HashSet.HashSet<Product.VariantId> = HashSet.empty(),
  ): ReturnType<typeof activeBills> => {
    const next = Array.filter(Array.dedupe(variantIds), (id) => !HashSet.has(seen, id));
    return Array.isReadonlyArrayNonEmpty(next)
      ? Effect.flatMap(activeBills(companyId, next), (read) =>
          billsBeneath(
            companyId,
            Array.flatMap(read, Rules.usedBy),
            [...found, ...read],
            HashSet.union(seen, HashSet.fromIterable(next)),
          ),
        )
      : Effect.succeed(found);
  };

  /** How much of each variant is in the warehouse, wherever in it. */
  const onHandOf = (
    { company: { id: companyId }, warehouseId }: Asked,
    variantIds: ReadonlyArray<Product.VariantId>,
  ) =>
    Effect.map(
      Effect.forEach(
        Array.chunksOf(variantIds, StockRecord.maxLines),
        (some) => stock.availability({ companyId, variantIds: some, warehouseIds: [warehouseId] }),
        { concurrency: 1 },
      ),
      (read) =>
        HashMap.fromIterable(
          Array.map(Array.flatten(read), ({ variantId, onHand }) => [variantId, onHand] as const),
        ),
    );

  /** How many days buying each variant takes, of whoever is turned to first and says so. */
  const leadTimesOf = (variantIds: ReadonlyArray<Product.VariantId>) =>
    Effect.map(
      every((page) => terms.find({ in: { variantId: variantIds } }, page)),
      (found) =>
        HashMap.fromIterable(
          Array.flatMap(
            // The first in rank is written last, over the others.
            Array.reverse(Array.sort(found, SupplierProduct.Rank)),
            ({ variantId, leadTimeDays }) =>
              Array.map(Option.toArray(leadTimeDays), (days) => [variantId, days] as const),
          ),
        ),
    );

  /** What customers ordered of what is forecast, for a day of one of the periods. */
  const soldOf = Effect.fnUntraced(function* (
    { company, warehouseId }: Asked,
    foreseen: ReadonlyArray<Forecast.Forecast>,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(foreseen)) return [];
    const first = Array.min(
      Array.map(foreseen, ({ from }): string => from),
      Order.String,
    );
    // The day of one that has none is the company's, which may begin before that of UTC.
    const wantedSince = CalendarDate.addDays(CalendarDate.CalendarDate.make(first), -1);
    const found = yield* every((page) =>
      reservations.find(
        {
          eq: { companyId: company.id, warehouseId, demand: "sales-order" },
          in: { variantId: Array.dedupe(variantsOf(foreseen)) },
          wantedSince,
        },
        page,
      ),
    ).pipe(asPlanner("Reservations"));

    return yield* Effect.forEach(
      found,
      ({ variantId, quantity, fulfilled, status, requestedOn, audit }) =>
        Effect.map(
          Option.match(requestedOn, {
            onNone: () => dateAt(company, audit.createdAt),
            onSome: Effect.succeed,
          }),
          (on) => ({ variantId, on, quantity: status === "released" ? fulfilled : quantity }),
        ),
      { concurrency: 1 },
    );
  });

  return Effect.fnUntraced(function* (asked: Asked) {
    const { company, warehouseId, today } = asked;
    const { id: companyId } = company;
    const eq = { companyId, warehouseId };
    const promised = yield* every((page) =>
      reservations.find({ eq, in: { status: ["active", "partially-fulfilled"] } }, page),
    ).pipe(asPlanner("Reservations"));
    const expected = yield* every((page) =>
      arrivals.find({ eq: { ...eq, status: "expected" } }, page),
    ).pipe(asPlanner("Arrivals"));
    const kept = yield* every((page) => rules.find({ eq }, page)).pipe(
      asPlanner("ReplenishmentRules"),
    );
    // Planning's own are planned anew.
    const planned = Array.filter(
      yield* every((page) => orders.find({ eq: { ...eq, status: "planned" } }, page)),
      isFirm,
    );
    const named = yield* bills.getMany(
      Array.dedupe(
        Array.getSomes(Array.map(planned, ({ billOfMaterialsId }) => billOfMaterialsId)),
      ),
    );
    const foreseen = yield* every((page) =>
      forecasts.find({ eq, range: { until: { gte: today } } }, page),
    );
    const wanted = Array.flatMap([promised, expected, kept, planned, foreseen], variantsOf);
    const current = Array.dedupeWith(
      yield* billsBeneath(companyId, [...wanted, ...Array.flatMap(named, Rules.usedBy)], named),
      (left, right) => left.id === right.id,
    );
    const variantIds = Array.dedupe([
      ...wanted,
      ...variantsOf(current),
      ...Array.flatMap(current, Rules.usedBy),
    ]);
    const routed = Array.dedupeWith(
      [
        ...(yield* routings.getMany(
          Array.dedupe(Array.getSomes(Array.map(planned, ({ routingId }) => routingId))),
        )),
        ...(yield* activeRoutings(companyId, Array.dedupe(variantsOf([...current, ...planned])))),
      ],
      (left, right) => left.id === right.id,
    );
    const snapshot: Planned.Snapshot = {
      today,
      products: yield* productsOf(products, variantIds),
      units: yield* unitsIn(units),
      onHand: yield* onHandOf(asked, variantIds).pipe(asPlanner("Stock")),
      needs: Array.map(promised, (each) => ({
        variantId: each.variantId,
        quantity: Reservation.openOf(each),
        on: each.requestedOn,
        isSold: each.demand === "sales-order",
      })),
      forecasts: foreseen,
      sold: yield* soldOf(asked, foreseen),
      lotSizes: yield* every((page) => lotSizes.find({ eq }, page)),
      supplies: Array.map(expected, (each) => ({
        variantId: each.variantId,
        quantity: IncomingStock.openOf(each),
        expectedOn: each.expectedOn,
        source: { kind: each.supply, documentId: each.documentId, lineId: each.lineId },
      })),
      orders: planned,
      rules: kept,
      bills: current,
      routings: routed,
      centres: RoutingRules.centresById(
        yield* centres.getMany(Array.dedupe(Array.flatMap(routed, RoutingRules.centresOf))),
      ),
      leadTimes: yield* leadTimesOf(variantIds),
    };

    return snapshot;
  });
};

/** Reads the snapshot that a run plans from. */
export const snapshots = Effect.map(dependencies, readerOf);
