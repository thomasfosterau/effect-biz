/** What is made and bought of what a plan says. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import type * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import * as Quantity from "../../Quantity.js";
import type * as PlanningRun from "../PlanningRun.js";
import type * as WorkOrder from "../WorkOrder.js";
import { violation } from "./violation.js";

/**
 * Whether an order stays as it is, whatever is planned. One that planning made,
 * and that nobody has changed or released since, is planning's own to change.
 */
export const isFirm =
  (planner: string) =>
  ({ status, origin, audit }: WorkOrder.WorkOrder): boolean =>
    status !== "planned" ||
    audit.updatedBy !== planner ||
    !Option.exists(origin, ({ kind }) => kind === "planning");

/** When an order was last settled by somebody: what was done for it since does not count. */
const settledAt = ({ released, audit }: WorkOrder.WorkOrder) =>
  Option.match(released, { onNone: () => audit.updatedAt, onSome: ({ at }) => at });

/**
 * Refuses a run that is no longer what the warehouse needs: one that was
 * planned after it, or some order that it does not know as it is now.
 */
export const checkLatest = (
  run: PlanningRun.PlanningRun,
  runs: ReadonlyArray<PlanningRun.PlanningRun>,
  orders: ReadonlyArray<WorkOrder.WorkOrder>,
  planner: string,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Array.some(runs, ({ id }) => id > run.id) ||
  Array.some(
    orders,
    (order) =>
      isFirm(planner)(order) && DateTime.isGreaterThan(settledAt(order), run.audit.createdAt),
  )
    ? Result.fail(
        violation("superseded", "The warehouse was planned again, or its work orders changed"),
      )
    : Result.void;

/** What a planned order is to be: how much, and when. */
export type Settings = Required<Pick<WorkOrder.UpdateInput, "quantity" | "startsOn" | "dueOn">>;

/** What a line says of the order that is to be made of it. */
const settingsOf = ({ quantity, actBy, dueOn }: PlanningRun.PlanLine): Settings => ({
  quantity,
  startsOn: actBy,
  dueOn: Option.getOrElse(dueOn, () => actBy),
});

const isSo = (order: WorkOrder.WorkOrder, { quantity, startsOn, dueOn }: Settings): boolean =>
  order.startsOn === startsOn &&
  order.dueOn === dueOn &&
  order.quantity.unit === quantity.unit &&
  BigDecimal.equals(order.quantity.amount, quantity.amount);

/** What has to be done for the orders to be what a plan says. */
export interface Changes {
  /** Lines that no order is left for. */
  readonly create: ReadonlyArray<{
    readonly line: PlanningRun.PlanLine;
    readonly settings: Settings;
  }>;
  /** Orders that are to be different. */
  readonly update: ReadonlyArray<{
    readonly order: WorkOrder.WorkOrder;
    readonly settings: Settings;
  }>;
  /** Orders that nothing needs. */
  readonly cancel: ReadonlyArray<WorkOrder.WorkOrder>;
}

const Days = Order.combineAll([
  Order.mapInput(Order.String, ({ dueOn }: Settings): string => dueOn),
  Order.mapInput(Order.String, ({ startsOn }: Settings): string => startsOn),
]);

/**
 * What makes planning's own orders into what the plan says is to be made, with
 * as few new ones as can be: the first order of a variant becomes what its
 * first line says, and so on. Once it is done there is nothing left to do, so
 * whoever was stopped halfway starts again.
 */
export const reconcile = (
  lines: ReadonlyArray<PlanningRun.PlanLine>,
  orders: ReadonlyArray<WorkOrder.WorkOrder>,
): Changes => {
  const wanted = Array.sort(
    Array.map(
      Array.filter(lines, ({ kind }) => kind === "make"),
      (line) => ({ line, settings: settingsOf(line) }),
    ),
    Order.mapInput(Days, ({ settings }: { readonly settings: Settings }) => settings),
  );
  const own = Array.sort(orders, Days);
  const variantIds = Array.dedupe([
    ...Array.map(wanted, ({ line }) => line.variantId),
    ...Array.map(own, ({ variantId }) => variantId),
  ]);
  const each = Array.map(variantIds, (variantId): Changes => {
    const toMake = Array.filter(wanted, ({ line }) => line.variantId === variantId);
    const made = Array.filter(own, (order) => order.variantId === variantId);
    return {
      create: Array.drop(toMake, made.length),
      update: Array.filter(
        Array.zipWith(made, toMake, (order, { settings }) => ({ order, settings })),
        ({ order, settings }) => !isSo(order, settings),
      ),
      cancel: Array.drop(made, toMake.length),
    };
  });
  return {
    create: Array.flatMap(each, ({ create }) => create),
    update: Array.flatMap(each, ({ update }) => update),
    cancel: Array.flatMap(each, ({ cancel }) => cancel),
  };
};

/** Something to buy, how much of it, and by when. */
export interface Purchase {
  /** What it is. */
  readonly variantId: Product.VariantId;
  /** How much of it, in its product's own unit. */
  readonly quantity: Quantity.Quantity;
  /** The day that it is needed. */
  readonly neededBy: CalendarDate.CalendarDate;
}

const zero = BigDecimal.fromBigInt(0n);

/** What is left of some lines, the first needed first, once so much is being bought already. */
const without = (
  lines: ReadonlyArray<PlanningRun.PlanLine>,
  covered: BigDecimal.BigDecimal,
): ReadonlyArray<{ readonly line: PlanningRun.PlanLine; readonly amount: BigDecimal.BigDecimal }> =>
  Array.filter(
    Array.mapAccum(lines, covered, (left, line) => {
      const used = BigDecimal.min(left, line.quantity.amount);
      return [
        BigDecimal.subtract(left, used),
        { line, amount: BigDecimal.subtract(line.quantity.amount, used) },
      ] as const;
    })[1],
    ({ amount }) => BigDecimal.isPositive(amount),
  );

/**
 * What of a plan is to be bought next, less what somebody is already buying
 * and the plan does not know of: of each variant, all that has to be ordered
 * by the earliest day that anything of it does. What comes after that is for a
 * later run to say, as it may change until then.
 */
export const nextPurchases = (
  lines: ReadonlyArray<PlanningRun.PlanLine>,
  covered: HashMap.HashMap<Product.VariantId, BigDecimal.BigDecimal>,
): ReadonlyArray<Purchase> => {
  const toBuy = Array.sort(
    Array.filter(lines, ({ kind }) => kind === "buy"),
    Order.combineAll([
      Order.mapInput(Order.String, ({ actBy }: PlanningRun.PlanLine): string => actBy),
      Order.mapInput(Order.String, ({ id }: PlanningRun.PlanLine): string => id),
    ]),
  );
  return Array.flatMap(
    Array.dedupe(Array.map(toBuy, ({ variantId }) => variantId)),
    (variantId): ReadonlyArray<Purchase> => {
      const left = without(
        Array.filter(toBuy, (line) => line.variantId === variantId),
        Option.getOrElse(HashMap.get(covered, variantId), () => zero),
      );
      if (!Array.isReadonlyArrayNonEmpty(left)) return [];
      const { line } = Array.headNonEmpty(left);
      const next = Array.filter(left, (each) => each.line.actBy === line.actBy);
      return [
        {
          variantId,
          quantity: new Quantity.Quantity({
            amount: BigDecimal.sumAll(Array.map(next, ({ amount }) => amount)),
            unit: line.quantity.unit,
          }),
          neededBy: Option.getOrElse(line.neededOn, () => line.actBy),
        },
      ];
    },
  );
};
