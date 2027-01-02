/** What a work order costs, beside the stock that inventory values. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type * as Product from "../../catalogue/Product.js";
import type * as Currency from "../../Currency.js";
import * as Decimal from "../../Decimal.js";
import { type Happened, happened } from "../../internal/service.js";
import type * as StockMove from "../../inventory/StockMove.js";
import type * as ValuationEntry from "../../inventory/ValuationEntry.js";
import * as Money from "../../Money.js";
import type * as Quantity from "../../Quantity.js";
import type * as RolledUpCost from "../RolledUpCost.js";
import type * as WorkCentre from "../WorkCentre.js";
import type * as WorkOrder from "../WorkOrder.js";
import * as WorkOrderCost from "../WorkOrderCost.js";
import * as WorkOrderEvent from "../WorkOrderEvent.js";
import type { Wanted } from "./doing.js";
import { costRounding } from "./ordering.js";

const sixty = BigDecimal.fromBigInt(60n);

const elements = WorkOrderCost.Element.literals;

type Work = keyof WorkCentre.Rates;

const work: ReadonlyArray<Work> = ["labour", "machine", "overhead"];

/** An amount for so many of so many, rounded. Nothing is made by the none, and no hour is without minutes. */
const shareOf = (
  { amount, currency }: Money.Money,
  numerator: BigDecimal.BigDecimal,
  denominator: BigDecimal.BigDecimal,
) =>
  Money.make(
    Option.getOrElse(
      Decimal.divide(BigDecimal.multiply(amount, numerator), denominator, costRounding),
      () => Decimal.zero,
    ),
    currency,
  );

const totalOf = (amounts: ReadonlyArray<Money.Money>, currency: Currency.CurrencyCode) =>
  Money.make(BigDecimal.sumAll(Array.map(amounts, ({ amount }) => amount)), currency);

const isSomething = ({ amount }: Money.Money) => !BigDecimal.isZero(amount);

const lineFor = (
  element: WorkOrderCost.Element,
  amount: Option.Option<Money.Money>,
  of: Partial<Pick<WorkOrderCost.Line, "lineId" | "operation">> = {},
): WorkOrderCost.Line => ({
  element: Option.some(element),
  lineId: Option.none(),
  operation: Option.none(),
  ...of,
  amount,
});

/** What an order is to cost, by the roll-up of its bill. */
export const toSpend = (
  { quantity }: Pick<WorkOrder.WorkOrder, "quantity">,
  /** How much the bill makes at once, in the product's own unit. */
  batch: Quantity.Quantity,
  { components, operations, cost: { currency } }: RolledUpCost.RolledUpCost,
): ReadonlyArray<WorkOrderCost.Line> => {
  const all: Record<WorkOrderCost.Element, ReadonlyArray<Money.Money>> = {
    material: Array.map(components, ({ cost }) => cost),
    labour: Array.map(operations, ({ labour }) => labour),
    machine: Array.map(operations, ({ machine }) => machine),
    overhead: Array.map(operations, ({ overhead }) => overhead),
  };
  return Array.map(elements, (element) =>
    lineFor(
      element,
      Option.some(shareOf(totalOf(all[element], currency), quantity.amount, batch.amount)),
    ),
  );
};

const linesIn = (records: ReadonlyArray<WorkOrderCost.WorkOrderCost>, kind: WorkOrderCost.Kind) =>
  Array.flatMap(records, (each) => (each.kind === kind ? each.lines : []));

const amountsOf = (lines: ReadonlyArray<WorkOrderCost.Line>) =>
  Array.flatMap(lines, ({ amount }) => Option.toArray(amount));

/**
 * What some minutes of an operation cost, at what its work centre costs now.
 * Minutes that are taken back take their share of what was recorded, as
 * nobody knows which of them were wrong, or what an hour cost then.
 */
export const worked = (
  records: ReadonlyArray<WorkOrderCost.WorkOrderCost>,
  { rates }: Pick<WorkCentre.WorkCentre, "rates">,
  { operation, minutes }: WorkOrder.ReportInput,
  /** The minutes that were reported of it before. */
  before: BigDecimal.BigDecimal,
): ReadonlyArray<WorkOrderCost.Line> => {
  const recorded = (element: Work) => {
    const lines = Array.filter(
      linesIn(records, "spent"),
      (line) =>
        Option.contains(line.element, element) && Option.contains(line.operation, operation),
    );
    return totalOf(amountsOf(lines), rates[element].currency);
  };
  return Array.flatMap(work, (element) => {
    const amount = BigDecimal.isNegative(minutes)
      ? shareOf(recorded(element), minutes, before)
      : shareOf(rates[element], minutes, sixty);
    return isSomething(amount)
      ? [lineFor(element, Option.some(amount), { operation: Option.some(operation) })]
      : [];
  });
};

/** What is wanted that inventory neither keeps nor values. */
export const unkept = (wanted: ReadonlyArray<Wanted>): ReadonlyArray<Wanted> =>
  Array.filter(wanted, ({ component }) => !component.isStocked);

/** What was used that inventory does not value costs, by what one of each costs. */
export const used = (
  wanted: ReadonlyArray<Wanted>,
  costs: HashMap.HashMap<Product.VariantId, Money.Money>,
): ReadonlyArray<WorkOrderCost.Line> =>
  Array.map(unkept(wanted), ({ component: { id, variantId }, quantity }) =>
    lineFor(
      "material",
      Option.map(HashMap.get(costs, variantId), (cost) =>
        shareOf(cost, quantity.amount, Decimal.one),
      ),
      { lineId: Option.some(id) },
    ),
  );

/**
 * What the moves of a kind came to, added to what stock is worth and beside
 * it. What stock turned out to cost later is not of the order any more.
 */
const movedBy = (
  entries: ReadonlyArray<ValuationEntry.ValuationEntry>,
  kind: StockMove.Kind,
  currency: Currency.CurrencyCode,
) =>
  totalOf(
    Array.flatMap(entries, (entry) =>
      (entry.kind === "in" || entry.kind === "out") && Option.contains(entry.moveKind, kind)
        ? [entry.total, entry.variance]
        : [],
    ),
    currency,
  );

/** What an order cost, by its records and by what its moves were worth. */
export const reportOf = (
  { id }: WorkOrder.WorkOrder,
  records: ReadonlyArray<WorkOrderCost.WorkOrderCost>,
  entries: ReadonlyArray<ValuationEntry.ValuationEntry>,
  currency: Currency.CurrencyCode,
): WorkOrderCost.Report => {
  const spending = linesIn(records, "spent");
  const plan = linesIn(records, "planned");
  const taken = movedBy(entries, "production-consume", currency);
  const sumFor = (lines: ReadonlyArray<WorkOrderCost.Line>, element: WorkOrderCost.Element) =>
    amountsOf(Array.filter(lines, (line) => Option.contains(line.element, element)));
  const ifPlanned = (amounts: ReadonlyArray<Money.Money>) =>
    Array.isReadonlyArrayNonEmpty(plan) ? Option.some(totalOf(amounts, currency)) : Option.none();
  const each = Array.map(elements, (element) => ({
    element,
    planned: ifPlanned(sumFor(plan, element)),
    spent: totalOf(
      [
        ...sumFor(spending, element),
        // What went out of stock is less than nothing there.
        ...(element === "material" ? [Money.make(BigDecimal.negate(taken.amount), currency)] : []),
      ],
      currency,
    ),
  }));
  const spent = totalOf(
    Array.map(each, (one) => one.spent),
    currency,
  );
  const made = movedBy(entries, "production-output", currency);

  return {
    workOrderId: id,
    elements: each,
    planned: ifPlanned(amountsOf(plan)),
    spent,
    made,
    difference: Money.make(BigDecimal.subtract(spent.amount, made.amount), currency),
    uncosted: Array.dedupe(
      Array.flatMap(spending, ({ lineId, amount }) =>
        Option.isNone(amount) ? Option.toArray(lineId) : [],
      ),
    ),
    records,
  };
};

/** What closing an order expenses: nothing when it cost what it made is worth. */
export const expensed = ({ difference }: WorkOrderCost.Report): ReadonlyArray<WorkOrderCost.Line> =>
  isSomething(difference)
    ? [
        {
          element: Option.none(),
          lineId: Option.none(),
          operation: Option.none(),
          amount: Option.some(difference),
        },
      ]
    : [];

/** That a cost was recorded, which says nothing of what it is. */
export const recorded = (
  order: WorkOrder.WorkOrder,
  costId: WorkOrderCost.WorkOrderCostId,
): Happened =>
  happened(WorkOrderEvent.CostRecorded, { ...WorkOrderEvent.payloadOf(order), costId });
