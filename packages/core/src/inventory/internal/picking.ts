/** Works out what each shipment is to take of what is set aside. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Decimal from "../../Decimal.js";
import * as Reservation from "../Reservation.js";
import * as Shipment from "../Shipment.js";

/** The statuses of shipments that have yet to leave. */
export const waiting = ["draft", "picking", "packed"] as const;

const { subtract } = BigDecimal;

type Allocations = ReadonlyArray<Reservation.Allocation>;

const totalOf = (those: Allocations) =>
  BigDecimal.sumAll(Array.map(those, ({ quantity }) => quantity));

/** Whether two are of one lot in one location. */
export const isAt =
  (one: Pick<Reservation.Allocation, "locationId" | "lotId">) =>
  (other: Pick<Reservation.Allocation, "locationId" | "lotId">): boolean =>
    one.locationId === other.locationId && Equal.equals(one.lotId, other.lotId);

/** Splits what there is in what is taken, up to an amount, and what is left. */
const taking = (from: Allocations, amount: BigDecimal.BigDecimal) =>
  Array.reduce(
    from,
    { taken: Array.empty<Reservation.Allocation>(), left: Array.empty<Reservation.Allocation>() },
    ({ taken, left }, each) => {
      const quantity = BigDecimal.max(
        BigDecimal.min(each.quantity, subtract(amount, totalOf(taken))),
        Decimal.zero,
      );
      const rest = subtract(each.quantity, quantity);
      return {
        taken: BigDecimal.isPositive(quantity) ? [...taken, { ...each, quantity }] : taken,
        left: BigDecimal.isPositive(rest) ? [...left, { ...each, quantity: rest }] : left,
      };
    },
  );

/** What is left of allocations after some picks, each from its own place. */
const without = (from: Allocations, picks: Allocations): Allocations =>
  Array.reduce(picks, from, (left, pick) => {
    const isThere = isAt(pick);
    return [
      ...Array.filter(left, (each) => !isThere(each)),
      ...taking(Array.filter(left, isThere), pick.quantity).left,
    ];
  });

/** How much of a line is still to be picked; none once it is packed. */
const unpickedOf = ({ status }: Shipment.Shipment, line: Shipment.ShipmentLine) =>
  status === "packed" ? Decimal.zero : subtract(line.quantity, Shipment.pickedOf(line));

/**
 * What each line of some shipments is to take next of what is set aside for
 * it, by the line's id, the first shipment first.
 */
export const suggestionsFor = (
  reservations: ReadonlyArray<Reservation.Reservation>,
  shipments: ReadonlyArray<Shipment.Shipment>,
): HashMap.HashMap<string, Allocations> =>
  HashMap.fromIterable(
    Array.flatMap(reservations, ({ id, allocations }) => {
      const mine = Array.flatMap(shipments, (shipment) =>
        Array.flatMap(shipment.lines, (line) =>
          line.reservationId === id ? [{ shipment, line }] : [],
        ),
      );
      const free = without(
        allocations,
        Array.flatMap(mine, ({ line }) => line.picks),
      );
      return Array.reduce(
        mine,
        { free, given: Array.empty<readonly [string, Allocations]>() },
        (so, { shipment, line }) => {
          const { taken, left } = taking(so.free, unpickedOf(shipment, line));
          return { free: left, given: [...so.given, [line.id, taken] as const] };
        },
      ).given;
    }),
  );

/** How much of a reservation is set aside and in no shipment yet. */
export const unclaimedOf = (
  reservation: Reservation.Reservation,
  shipments: ReadonlyArray<Shipment.Shipment>,
): BigDecimal.BigDecimal =>
  BigDecimal.max(
    subtract(
      Reservation.reservedOf(reservation),
      BigDecimal.sumAll(
        Array.flatMap(shipments, ({ lines }) =>
          Array.flatMap(lines, ({ reservationId, quantity }) =>
            reservationId === reservation.id ? [quantity] : [],
          ),
        ),
      ),
    ),
    Decimal.zero,
  );

/** A line with an amount picked from a place, in place of what was from there before. */
export const withPick = (
  line: Shipment.ShipmentLine,
  pick: Omit<Reservation.Allocation, "quantity"> & {
    readonly quantity: BigDecimal.BigDecimal;
  },
): Shipment.ShipmentLine => {
  const isThere = isAt(pick);
  const others = Array.filter(line.picks, (each) => !isThere(each));
  return {
    ...line,
    picks: BigDecimal.isPositive(pick.quantity) ? [...others, pick] : others,
  };
};

/** What some shipments take next, with what nothing is set aside for any more. */
export const picksOf = (
  shipments: ReadonlyArray<Shipment.Shipment>,
  suggestions: HashMap.HashMap<string, Allocations>,
) =>
  Array.flatMap(shipments, (shipment) =>
    Array.map(shipment.lines, (line) => {
      const picks = Option.getOrElse(HashMap.get(suggestions, line.id), (): Allocations => []);
      return {
        shipmentId: shipment.id,
        line,
        picks,
        short: subtract(unpickedOf(shipment, line), totalOf(picks)),
      };
    }),
  );
