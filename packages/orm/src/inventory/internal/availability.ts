/** Adds up what warehouses have, for whoever asks: services, rules and the catalogue. */

import { rowsOf } from "./books.js";
import { InventoryStores } from "./stores.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as Reservation from "@thomasfosterau/effect-biz/inventory/Reservation";
import * as StockLevel from "@thomasfosterau/effect-biz/inventory/StockLevel";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";

/** Which of a tenant's stock to add up. */
export interface Which {
  readonly companyId?: Tenancy.CompanyId;
  readonly variantIds: ReadonlyArray<Product.VariantId>;
  readonly warehouseIds?: ReadonlyArray<Location.WarehouseId>;
  readonly by?: CalendarDate.CalendarDate;
}

const sumOf = <A>(rows: ReadonlyArray<A>, amountOf: (row: A) => BigDecimal.BigDecimal) =>
  BigDecimal.sumAll(Array.map(rows, amountOf));

/** What adds up what there is. */
export const availabilityReader = Effect.map(
  Effect.all(
    {
      levels: InventoryStores.from("levels"),
      locations: InventoryStores.from("locations"),
      reservations: InventoryStores.from("reservations"),
      incoming: InventoryStores.from("incoming"),
    },
    { concurrency: 1 },
  ),
  ({ levels, locations, reservations, incoming }) =>
    /** What each warehouse has of each variant, where it has or expects or owes any. */
    Effect.fnUntraced(function* ({ companyId, variantIds, warehouseIds, by }: Which) {
      if (!Array.isReadonlyArrayNonEmpty(variantIds)) return [];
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
      const coming = Array.filter(
        yield* rowsOf((page) =>
          incoming.find({ eq: { ...eq, status: "expected" }, in: within }, page),
        ),
        ({ expectedOn }) => by === undefined || !Option.exists(expectedOn, (on) => on > by),
      );
      const named = Array.dedupe(Array.map(there, ({ locationId }) => locationId));
      const known = HashMap.fromIterable(
        Array.map(yield* locations.getMany(named), (each) => [each.id, each] as const),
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
      return Array.map(
        Array.dedupeWith(every, isSame),
        ({ variantId, warehouseId }): StockLevel.Availability => {
          const isIt = (each: Where) => isSame(each, { variantId, warehouseId });
          const here = Array.filter(there, isIt);
          const onHand = sumOf(here, (each) => each.onHand);
          const arriving = sumOf(Array.filter(coming, isIt), IncomingStock.openOf);
          const outgoing = sumOf(Array.filter(wanted, isIt), Reservation.openOf);
          return {
            variantId,
            warehouseId,
            onHand,
            reserved: sumOf(here, (each) => each.reserved),
            available: sumOf(Array.filter(here, isPickable), StockLevel.availableOf),
            incoming: arriving,
            outgoing,
            projected: BigDecimal.subtract(BigDecimal.sum(onHand, arriving), outgoing),
          };
        },
      );
    }),
);
