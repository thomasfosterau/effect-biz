/**
 * Who is served first when there is not enough of something, and which of the
 * stock there is they are given. The first come are served first unless the
 * host says otherwise, with the stock that expires soonest.
 *
 * See {@link AllocationStrategy} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import type * as Location from "./Location.js";
import type * as Lot from "./Lot.js";
import type * as Reservation from "./Reservation.js";
import type * as StockLevel from "./StockLevel.js";

/** Stock that may be set aside: what there is in a location, and the lot of it. */
export interface Candidate {
  /** What there is. */
  readonly level: StockLevel.StockLevel;
  /** Where it is. */
  readonly location: Location.Location;
  /** The lot or serial number, where stock is told apart. */
  readonly lot: Option.Option<Lot.Lot>;
}

/** Who is served first, and with what. */
export interface Strategy {
  /** Which reservation is served before another. */
  readonly demand: O.Order<Reservation.Reservation>;
  /** Which stock is given before other stock. */
  readonly stock: O.Order<Candidate>;
}

/** Whatever has a day before what has none, the earliest first. */
const earliest = Option.makeOrder(O.String);
const soonest: O.Order<Option.Option<string>> = (left, right) =>
  Option.isSome(left) && Option.isSome(right)
    ? earliest(left, right)
    : O.flip(O.Boolean)(Option.isSome(left), Option.isSome(right));

const byCreation = O.mapInput(
  DateTime.Order,
  ({ audit }: Reservation.Reservation) => audit.createdAt,
);

/** The reservation wanted soonest first, then the one made first. */
export const byRequestedDate: O.Order<Reservation.Reservation> = O.combineAll([
  O.mapInput(soonest, ({ requestedOn }: Reservation.Reservation) => requestedOn),
  byCreation,
  O.mapInput(O.String, ({ id }: Reservation.Reservation) => id),
]);

/** The reservation that matters most first, then the one wanted soonest. */
export const byPriority: O.Order<Reservation.Reservation> = O.combine(
  O.flip(O.mapInput(O.Number, ({ priority }: Reservation.Reservation) => priority)),
  byRequestedDate,
);

const byLocation = O.combine(
  O.mapInput(O.String, ({ location }: Candidate) => location.code),
  O.mapInput(O.String, ({ level }: Candidate) => level.id),
);

/** What expires first goes first, then the lot that was registered first. */
export const firstExpired: O.Order<Candidate> = O.combineAll([
  O.mapInput(soonest, ({ lot }: Candidate) => Option.flatMap(lot, ({ expiresOn }) => expiresOn)),
  O.mapInput(earliest, ({ lot }: Candidate) => Option.map(lot, ({ id }): string => id)),
  byLocation,
]);

/** The lot that was registered first goes first, whenever it expires. */
export const firstIn: O.Order<Candidate> = O.combine(
  O.mapInput(earliest, ({ lot }: Candidate) => Option.map(lot, ({ id }): string => id)),
  byLocation,
);

/**
 * The strategy of the host.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as AllocationStrategy from "@thomasfosterau/effect-biz/inventory/AllocationStrategy";
 *
 * // Provide this to the inventory services to serve the customers that matter most first.
 * const layer = Layer.succeed(AllocationStrategy.AllocationStrategy, {
 *   demand: AllocationStrategy.byPriority,
 *   stock: AllocationStrategy.firstExpired,
 * });
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const AllocationStrategy: Context.Reference<Strategy> = Context.Reference<Strategy>(
  "@effect-biz/inventory/AllocationStrategy/AllocationStrategy",
  { defaultValue: () => ({ demand: byRequestedDate, stock: firstExpired }) },
);
