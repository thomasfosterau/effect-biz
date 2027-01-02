/** What is thought to be sold, less what was ordered of it. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import * as Decimal from "../../Decimal.js";
import * as Forecast from "../Forecast.js";
import { type Need, later } from "./netting.js";
import { violation } from "./violation.js";

/** Something that customers ordered, whether or not it has left, in its product's own unit. */
export interface Sold {
  readonly variantId: Product.VariantId;
  readonly quantity: BigDecimal.BigDecimal;
  /** The day that it was asked for, or that it was ordered on if it has none. */
  readonly on: CalendarDate.CalendarDate;
}

/** Refuses a period that ends before it begins. */
export const checkPeriod = ({
  from,
  until,
}: Pick<Forecast.Forecast, "from" | "until">): Result.Result<
  void,
  BizError.BusinessRuleViolation
> =>
  until < from
    ? Result.fail(violation("days", "It ends before it begins", { from, until }))
    : Result.void;

/** Refuses what there is never any of in a warehouse. */
export const checkStocked = (
  { kind }: Product.Product,
  variantId: Product.VariantId,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  kind === "stocked"
    ? Result.void
    : Result.fail(violation("not-stocked", "It is not kept in stock", { variantId }));

/** A forecast, and what of it nobody has ordered yet. */
interface Open {
  readonly forecast: Forecast.Forecast;
  readonly left: BigDecimal.BigDecimal;
}

/** The one that ends first is used first, as the others can still wait for more. */
const Ending = Order.combineAll([
  Order.mapInput(Order.String, ({ until }: Forecast.Forecast): string => until),
  Order.mapInput(Order.String, ({ from }: Forecast.Forecast): string => from),
  Order.mapInput(Order.String, ({ id }: Forecast.Forecast): string => id),
]);

/** Takes an order off the forecasts of its day, one after another until all of it counts. */
const less = (forecasts: ReadonlyArray<Open>, { quantity, on }: Sold): ReadonlyArray<Open> =>
  Array.mapAccum(forecasts, quantity, (rest, { forecast, left }): [BigDecimal.BigDecimal, Open] => {
    const taken = Forecast.isIn(forecast, on) ? BigDecimal.min(rest, left) : Decimal.zero;
    return [BigDecimal.subtract(rest, taken), { forecast, left: BigDecimal.subtract(left, taken) }];
  })[1];

/**
 * What the forecasts of one variant add to what is needed: of each, what nobody
 * has ordered yet, at the start of its period or today if that has begun. Nothing more is
 * expected of a period that is over.
 */
export const expected = (
  forecasts: ReadonlyArray<Forecast.Forecast>,
  sold: ReadonlyArray<Sold>,
  today: CalendarDate.CalendarDate,
): ReadonlyArray<Need> => {
  const open = Array.map(Array.sort(forecasts, Ending), (forecast): Open => ({
    forecast,
    left: forecast.quantity.amount,
  }));
  const inOrder = Array.sortWith(sold, ({ on }): string => on, Order.String);
  return Array.flatMap(
    Array.reduce(inOrder, open, less),
    ({ forecast: { variantId, from, until }, left }) =>
      until >= today && BigDecimal.isPositive(left)
        ? [{ variantId, quantity: left, on: Option.some(later(from, today)) }]
        : [],
  );
};
