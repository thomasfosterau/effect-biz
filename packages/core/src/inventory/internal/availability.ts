/** Adds up what warehouses have, for whoever asks: services, rules and the catalogue. */

import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Audit from "../../Audit.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import type * as Tenancy from "../../Tenancy.js";
import * as IncomingStock from "../IncomingStock.js";
import * as IncomingStockRepository from "../IncomingStockRepository.js";
import type * as Location from "../Location.js";
import * as LocationRepository from "../LocationRepository.js";
import * as Reservation from "../Reservation.js";
import * as ReservationRepository from "../ReservationRepository.js";
import * as StockLevel from "../StockLevel.js";
import * as StockLevelRepository from "../StockLevelRepository.js";
import { rowsOf } from "./books.js";

/** Which of a tenant's stock to add up. */
export interface Which {
  readonly companyId?: Tenancy.CompanyId;
  readonly variantIds: ReadonlyArray<Product.VariantId>;
  readonly warehouseIds?: ReadonlyArray<Location.WarehouseId>;
  readonly by?: CalendarDate.CalendarDate;
}

const sumOf = <A>(rows: ReadonlyArray<A>, amountOf: (row: A) => BigDecimal.BigDecimal) =>
  BigDecimal.sumAll(Arr.map(rows, amountOf));

/** What adds up what there is. */
export const availabilityReader = Effect.map(
  Effect.all(
    {
      levels: StockLevelRepository.StockLevelRepository,
      locations: LocationRepository.LocationRepository,
      reservations: ReservationRepository.ReservationRepository,
      incoming: IncomingStockRepository.IncomingStockRepository,
    },
    { concurrency: 1 },
  ),
  ({ levels, locations, reservations, incoming }) =>
    /** What each warehouse has of each variant, where it has or expects or owes any. */
    Effect.fnUntraced(function* ({ companyId, variantIds, warehouseIds, by }: Which) {
      if (!Arr.isReadonlyArrayNonEmpty(variantIds)) return [];
      const eq = { ...(companyId !== undefined && { companyId }) };
      const within = {
        variantId: variantIds,
        ...(warehouseIds !== undefined && { warehouseId: warehouseIds }),
      };
      const there = yield* rowsOf((page) =>
        levels.find({ eq: { ...eq, isEmpty: false }, in: within }, page),
      );
      const wanted = yield* rowsOf((page) =>
        reservations.find(
          { eq, in: { ...within, status: ["active", "partially-fulfilled"] } },
          page,
        ),
      );
      const coming = Arr.filter(
        yield* rowsOf((page) =>
          incoming.find({ eq: { ...eq, status: "expected" }, in: within }, page),
        ),
        ({ expectedOn }) => by === undefined || !Option.exists(expectedOn, (on) => on > by),
      );
      const named = Arr.dedupe(Arr.map(there, ({ locationId }) => locationId));
      const known = HashMap.fromIterable(
        Arr.map(yield* locations.getMany(named), (each) => [each.id, each] as const),
      );
      const isPickable = ({ locationId }: StockLevel.StockLevel) =>
        Option.exists(
          HashMap.get(known, locationId),
          (each) => each.kind === "internal" && each.isPickable && !Audit.isArchived(each),
        );
      type Where = Pick<StockLevel.StockLevel, "variantId" | "warehouseId">;
      const isSame = (left: Where, right: Where) =>
        left.variantId === right.variantId && left.warehouseId === right.warehouseId;
      const every: ReadonlyArray<Where> = [...there, ...wanted, ...coming];
      return Arr.map(
        Arr.dedupeWith(every, isSame),
        ({ variantId, warehouseId }): StockLevel.Availability => {
          const isIt = (each: Where) => isSame(each, { variantId, warehouseId });
          const here = Arr.filter(there, isIt);
          const onHand = sumOf(here, (each) => each.onHand);
          const arriving = sumOf(Arr.filter(coming, isIt), IncomingStock.openOf);
          const outgoing = sumOf(Arr.filter(wanted, isIt), Reservation.openOf);
          return {
            variantId,
            warehouseId,
            onHand,
            reserved: sumOf(here, (each) => each.reserved),
            available: sumOf(Arr.filter(here, isPickable), StockLevel.availableOf),
            incoming: arriving,
            outgoing,
            projected: BigDecimal.subtract(BigDecimal.sum(onHand, arriving), outgoing),
          };
        },
      );
    }),
);
