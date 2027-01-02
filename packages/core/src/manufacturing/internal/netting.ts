/**
 * What one variant is short of, day by day, and which of what is already
 * ordered covers it. Nothing here reads or writes.
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import * as ReplenishmentRule from "../../inventory/ReplenishmentRule.js";
import type * as PlanningRun from "../PlanningRun.js";

/** Something that leaves stock, in its product's own unit. */
export interface Need {
  readonly variantId: Product.VariantId;
  readonly quantity: BigDecimal.BigDecimal;
  /** The day it is to leave: as soon as can be, if none. */
  readonly on: Option.Option<CalendarDate.CalendarDate>;
  /** Whether it goes to a customer as it is, on a sales order: no unless given. */
  readonly isSold?: boolean;
}

/** Something that is already ordered, in its product's own unit. */
export interface Supply {
  readonly variantId: Product.VariantId;
  readonly quantity: BigDecimal.BigDecimal;
  /** The day it is to come, if anybody knows. */
  readonly expectedOn: Option.Option<CalendarDate.CalendarDate>;
  readonly source: PlanningRun.Supply;
}

/** What there is of one variant, and what becomes of it. */
export interface Stock {
  readonly onHand: BigDecimal.BigDecimal;
  readonly needs: ReadonlyArray<Need>;
  readonly supplies: ReadonlyArray<Supply>;
  readonly rule: Option.Option<ReplenishmentRule.ReplenishmentRule>;
}

/** Something more to get. */
export interface Shortage {
  readonly quantity: BigDecimal.BigDecimal;
  readonly neededOn: CalendarDate.CalendarDate;
}

/** Something that is already ordered, and the day by which there is too little without it. */
export interface Used {
  readonly supply: Supply;
  readonly neededOn: CalendarDate.CalendarDate;
}

/** What covers the needs of one variant. */
export interface Netted {
  readonly shortages: ReadonlyArray<Shortage>;
  readonly used: ReadonlyArray<Used>;
  /** What nothing needs of what is ordered. */
  readonly unused: ReadonlyArray<Supply>;
}

/** What is to come first is used first, and last of all what nobody knows the day of. */
const Arrival = Order.combineAll([
  Order.mapInput(Order.Boolean, ({ expectedOn }: Supply) => Option.isNone(expectedOn)),
  Order.mapInput(Option.makeOrder(Order.String), ({ expectedOn }: Supply) => expectedOn),
  Order.mapInput(Order.String, ({ source }: Supply) => source.documentId),
  Order.mapInput(Order.String, ({ source }: Supply) => source.lineId),
]);

/** The later of two days. */
export const later = (
  self: CalendarDate.CalendarDate,
  that: CalendarDate.CalendarDate,
): CalendarDate.CalendarDate => (self > that ? self : that);

/** The month and day of a day. */
const dayOfYear = (day: CalendarDate.CalendarDate): string => day.slice(5);

/** The days up to the last need on which a season of the rule begins, or has just ended. */
const turnsOf = (
  rule: Option.Option<ReplenishmentRule.ReplenishmentRule>,
  today: CalendarDate.CalendarDate,
  last: CalendarDate.CalendarDate,
): ReadonlyArray<CalendarDate.CalendarDate> => {
  const seasons = Option.match(rule, { onNone: () => [], onSome: (each) => each.seasons });
  if (!Array.isReadonlyArrayNonEmpty(seasons)) return [];
  return Array.unfold(today, (day) => {
    const next = CalendarDate.addDays(day, 1);
    const isTurn = Array.some(
      seasons,
      ({ from, to }) => from === dayOfYear(next) || to === dayOfYear(day),
    );
    return day >= last ? Option.none() : Option.some([isTurn ? [next] : [], next] as const);
  }).flat();
};

/** How far a variant's days have been gone through. */
interface State extends Netted {
  /** What there is at the end of the day. */
  readonly there: BigDecimal.BigDecimal;
}

/**
 * Goes through the days on which there may be too little: today, each day that
 * something leaves, and each that a season of the rule begins or ends. What is
 * ordered is used in the order that it comes, whether or not it comes in time,
 * as it can be hurried or put off; only what that does not cover is a shortage.
 *
 * Without a rule there is enough when there is none left over. `rounded` is
 * how much the unit allows that is at least an amount.
 */
export const net = (
  { onHand, needs, supplies, rule }: Stock,
  today: CalendarDate.CalendarDate,
  rounded: (amount: BigDecimal.BigDecimal) => BigDecimal.BigDecimal,
): Netted => {
  const dayOf = ({ on }: Need) =>
    later(
      Option.getOrElse(on, () => today),
      today,
    );
  const leaving = Array.groupBy(needs, (need): string => dayOf(need));
  const needed = Array.map(needs, dayOf);
  const last = Array.reduce(needed, today, later);
  const days = Array.sort(
    Array.dedupe([today, ...needed, ...turnsOf(rule, today, last)]),
    Order.String,
  );
  const shortOf = (there: BigDecimal.BigDecimal, day: CalendarDate.CalendarDate) =>
    Option.match(rule, {
      onNone: () =>
        BigDecimal.isNegative(there) ? Option.some(BigDecimal.negate(there)) : Option.none(),
      onSome: (each) => ReplenishmentRule.shortageOf(each, there, day),
    });

  const covered = (state: State, day: CalendarDate.CalendarDate): State =>
    Option.match(shortOf(state.there, day), {
      onNone: () => state,
      onSome: (short) =>
        Array.match(state.unused, {
          onEmpty: () => {
            const quantity = rounded(short);
            return {
              ...state,
              there: BigDecimal.sum(state.there, quantity),
              shortages: Array.append(state.shortages, { quantity, neededOn: day }),
            };
          },
          onNonEmpty: ([supply, ...unused]) =>
            covered(
              {
                ...state,
                unused,
                there: BigDecimal.sum(state.there, supply.quantity),
                used: Array.append(state.used, { supply, neededOn: day }),
              },
              day,
            ),
        }),
    });

  const start: State = {
    there: onHand,
    shortages: [],
    used: [],
    unused: Array.sort(supplies, Arrival),
  };
  const { shortages, used, unused } = Array.reduce(days, start, (state, day) => {
    const gone = BigDecimal.sumAll(Array.map(leaving[day] ?? [], ({ quantity }) => quantity));
    return covered({ ...state, there: BigDecimal.subtract(state.there, gone) }, day);
  });

  return { shortages, used, unused };
};
