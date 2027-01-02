/** What the commands that do the work of an order decide, and what they move. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as BizError from "../../BizError.js";
import type * as Unit from "../../catalogue/Unit.js";
import * as Decimal from "../../Decimal.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import type * as Location from "../../inventory/Location.js";
import type * as Lot from "../../inventory/Lot.js";
import * as Reservation from "../../inventory/Reservation.js";
import type * as StockMove from "../../inventory/StockMove.js";
import * as StockRecord from "../../inventory/StockRecord.js";
import * as Quantity from "../../Quantity.js";
import type * as WorkOrder from "../WorkOrder.js";
import * as WorkOrderEvent from "../WorkOrderEvent.js";
import * as Exploding from "./explosion.js";
import { revised } from "./ordering.js";
import { violation } from "./violation.js";

type Checked<A> = Result.Result<A, BizError.BusinessRuleViolation>;

const nothingOf = ({ unit }: Quantity.Quantity) =>
  new Quantity.Quantity({ amount: Decimal.zero, unit });

const plus = (left: Quantity.Quantity, right: Quantity.Quantity) =>
  new Quantity.Quantity({
    amount: BigDecimal.sum(left.amount, right.amount),
    unit: left.unit,
  });

/** What was done for an order so far. */
export const progressOf = ({ progress, quantity }: WorkOrder.WorkOrder): WorkOrder.Progress =>
  Option.getOrElse(progress, () => ({
    components: [],
    operations: [],
    made: nothingOf(quantity),
    scrapped: nothingOf(quantity),
    byProducts: [],
  }));

const doneOf = (done: ReadonlyArray<WorkOrder.Done>, lineId: WorkOrder.LineId) =>
  Option.match(
    Array.findFirst(done, (each) => each.lineId === lineId),
    { onNone: () => Decimal.zero, onSome: ({ quantity }) => quantity.amount },
  );

/** What was done of each line, with some more. */
const withMore = (
  done: ReadonlyArray<WorkOrder.Done>,
  more: ReadonlyArray<WorkOrder.Done>,
): ReadonlyArray<WorkOrder.Done> =>
  Array.reduce(more, done, (so, { lineId, quantity }) =>
    Array.some(so, (each) => each.lineId === lineId)
      ? Array.map(so, (each) =>
          each.lineId === lineId ? { lineId, quantity: plus(each.quantity, quantity) } : each,
        )
      : [...so, { lineId, quantity }],
  );

/** The line of a plan that has an id. */
export const lineIn = <A extends { readonly id: WorkOrder.LineId }>(
  lines: ReadonlyArray<A>,
  lineId: WorkOrder.LineId,
): Checked<A> =>
  Result.fromOption(
    Array.findFirst(lines, ({ id }) => id === lineId),
    () => violation("unknown-line", "The order has no such line", { lineId }),
  );

/** Some of a component to take, in its product's own unit. */
export interface Wanted {
  readonly component: WorkOrder.Component;
  readonly quantity: Quantity.Quantity;
  readonly lotId: Option.Option<Lot.LotId>;
  readonly locationId: Option.Option<Location.LocationId>;
}

/** What is still to be taken of each component to have taken so much. */
const stillOf = (
  order: WorkOrder.WorkOrder,
  targets: ReadonlyArray<readonly [WorkOrder.Component, Quantity.Quantity]>,
): ReadonlyArray<Wanted> => {
  const { components } = progressOf(order);
  return Array.flatMap(targets, ([component, { amount, unit }]) => {
    const left = BigDecimal.subtract(amount, doneOf(components, component.id));
    return BigDecimal.isPositive(left)
      ? [
          {
            component,
            quantity: new Quantity.Quantity({ amount: left, unit }),
            lotId: Option.none(),
            locationId: Option.none(),
          },
        ]
      : [];
  });
};

/** All that a plan says and was not taken yet. */
export const restOf = (order: WorkOrder.WorkOrder, { components }: WorkOrder.Plan) => {
  const rest = stillOf(
    order,
    Array.map(components, (component) => [component, component.quantity] as const),
  );
  return Array.isReadonlyArrayNonEmpty(rest)
    ? Result.succeed(rest)
    : Result.fail(violation("nothing-to-take", "All of its components were taken"));
};

/**
 * What all that was made by now uses, less what was taken: its share of what
 * the plan says, rounded up to what the unit counts, and never more than that.
 */
export const usedBy = (
  units: Unit.Units,
  order: WorkOrder.WorkOrder,
  { components }: WorkOrder.Plan,
  more: BigDecimal.BigDecimal,
) => {
  const { made, scrapped } = progressOf(order);
  const { amount: all } = order.quantity;
  const done = BigDecimal.min(BigDecimal.sumAll([made.amount, scrapped.amount, more]), all);
  return Result.map(
    Result.all(
      Array.map(components, (component) =>
        Result.map(
          Exploding.counted(
            units,
            { baseUnit: component.quantity.unit },
            {
              numerator: BigDecimal.multiply(component.quantity.amount, done),
              denominator: all,
            },
            "ceil",
          ),
          (quantity) => [component, quantity] as const,
        ),
      ),
    ),
    (targets) => stillOf(order, targets),
  );
};

/** What is left of a promise while picks are made from it. */
interface Left {
  readonly reservationId: Option.Option<Reservation.ReservationId>;
  /** How much of it may still leave. */
  readonly open: BigDecimal.BigDecimal;
  readonly allocations: ReadonlyArray<Reservation.Allocation>;
}

const outside: StockRecord.Place = { _tag: "Outside", outside: "production" };

/** What is promised to a component: nothing once its reservation was released. */
const promisedTo = (
  reservations: ReadonlyArray<Reservation.Reservation>,
  { id }: WorkOrder.Component,
): Left =>
  Option.match(
    Array.findFirst(
      reservations,
      ({ lineId, status }) =>
        lineId === id && (status === "active" || status === "partially-fulfilled"),
    ),
    {
      onNone: () => ({ reservationId: Option.none(), open: Decimal.zero, allocations: [] }),
      onSome: (each) => ({
        reservationId: Option.some(each.id),
        open: Reservation.openOf(each),
        allocations: each.allocations,
      }),
    },
  );

/** Whether something set aside is of the lot and in the location that were asked for. */
const isMeant =
  ({ lotId, locationId }: Wanted) =>
  (each: Reservation.Allocation): boolean =>
    Option.match(lotId, {
      onNone: () => true,
      onSome: (lot) => Option.contains(each.lotId, lot),
    }) &&
    Option.match(locationId, {
      onNone: () => true,
      onSome: (location) => each.locationId === location,
    });

/** Takes what is wanted from what is set aside, the first of it first. */
const draw = (allocations: ReadonlyArray<Reservation.Allocation>, wanted: Wanted) =>
  Array.reduce(
    allocations,
    {
      missing: wanted.quantity.amount,
      picks: Array.empty<Reservation.Allocation>(),
      allocations: Array.empty<Reservation.Allocation>(),
    },
    (so, each) => {
      const part = isMeant(wanted)(each) ? BigDecimal.min(each.quantity, so.missing) : Decimal.zero;
      const rest = BigDecimal.subtract(each.quantity, part);
      return {
        missing: BigDecimal.subtract(so.missing, part),
        picks: BigDecimal.isPositive(part) ? [...so.picks, { ...each, quantity: part }] : so.picks,
        allocations: BigDecimal.isPositive(rest)
          ? [...so.allocations, { ...each, quantity: rest }]
          : so.allocations,
      };
    },
  );

/** What to take for one line, and what is then left of the promise. */
const pickFor = (promised: Left, wanted: Wanted) => {
  const { component, quantity, lotId, locationId } = wanted;
  const { missing, picks, allocations } = draw(promised.allocations, wanted);
  if (BigDecimal.isPositive(missing) && Option.isNone(locationId)) {
    return Result.fail(
      violation(
        "not-set-aside",
        "Less is set aside for the order: say where the rest is to be taken from",
        {
          lineId: component.id,
          variantId: component.variantId,
          missing: BigDecimal.format(missing),
        },
      ),
    );
  }
  const open = BigDecimal.subtract(promised.open, BigDecimal.subtract(quantity.amount, missing));
  // What is taken elsewhere stands in for what is set aside, as far as the promise goes.
  const instead = BigDecimal.min(missing, open);
  const from = (amount: BigDecimal.BigDecimal) =>
    Array.filter(
      Array.map(Option.toArray(locationId), (location) => ({
        locationId: location,
        lotId,
        quantity: amount,
      })),
      (each) => BigDecimal.isPositive(each.quantity),
    );

  return Result.succeed({
    left: { ...promised, allocations, open: BigDecimal.subtract(open, instead) },
    promised: [...picks, ...from(instead)],
    beyond: from(BigDecimal.subtract(missing, instead)),
  });
};

/** The moves made so far, and what is left of each promise. */
interface Taking {
  readonly left: HashMap.HashMap<WorkOrder.LineId, Left>;
  readonly moves: ReadonlyArray<StockMove.Line>;
}

const noneTaken: Checked<Taking> = /* @__PURE__ */ Result.succeed({
  left: /* @__PURE__ */ HashMap.empty(),
  moves: [],
});

/**
 * The moves that take components out of stock, each from where it is set
 * aside, or from where its line says. What goes beyond the promise is taken
 * without it.
 */
export const takingMoves = (
  { warehouseId }: WorkOrder.WorkOrder,
  reservations: ReadonlyArray<Reservation.Reservation>,
  wanted: ReadonlyArray<Wanted>,
): Checked<ReadonlyArray<StockMove.Line>> => {
  const take = ({ left, moves }: Taking, each: Wanted): Checked<Taking> => {
    const { id, variantId } = each.component;
    const before = Option.getOrElse(HashMap.get(left, id), () =>
      promisedTo(reservations, each.component),
    );
    const moveOf =
      (reservationId: Option.Option<Reservation.ReservationId>) =>
      (pick: Reservation.Allocation): StockMove.Line => ({
        kind: "production-consume",
        sourceLineId: id,
        variantId,
        quantity: new Quantity.Quantity({ amount: pick.quantity, unit: each.quantity.unit }),
        from: { _tag: "Location", warehouseId, locationId: pick.locationId },
        to: outside,
        ...(Option.isSome(pick.lotId) && { lotId: pick.lotId.value }),
        ...(Option.isSome(reservationId) && { reservationId: reservationId.value }),
      });
    return Result.map(pickFor(before, each), ({ promised, beyond, left: after }) => ({
      left: HashMap.set(left, id, after),
      moves: [
        ...moves,
        ...Array.map(promised, moveOf(before.reservationId)),
        ...Array.map(beyond, moveOf(Option.none())),
      ],
    }));
  };

  return Result.map(
    Array.reduce(
      Array.filter(wanted, ({ component }) => component.isStocked),
      noneTaken,
      (so, each) => Result.flatMap(so, (taking) => take(taking, each)),
    ),
    ({ moves }) => moves,
  );
};

/** Something that was made, which inventory may keep. */
export interface Output extends Pick<
  WorkOrder.MadeLine,
  "lotId" | "lot" | "locationId" | "unitCost"
> {
  /** The line that it was expected as: a by-product's, or the order itself. */
  readonly lineId: string;
  readonly variantId: StockMove.Line["variantId"];
  /** How much, in any unit its product converts. */
  readonly quantity: Quantity.Quantity;
}

/** The line of a sales order that something was made for. */
const bringsFor = (origin: WorkOrder.WorkOrder["origin"]): Pick<StockMove.Line, "bringsFor"> =>
  Option.match(
    Option.filter(origin, ({ kind }) => kind === "sales-order"),
    {
      onNone: () => ({}),
      onSome: ({ id: documentId, lineId }) => ({
        bringsFor: {
          demand: "sales-order",
          documentId,
          ...(lineId !== undefined && { lineId }),
        },
      }),
    },
  );

/** The moves that put what was made into stock. */
export const makingMoves = (
  { id, warehouseId, origin }: WorkOrder.WorkOrder,
  expected: ReadonlyArray<{
    readonly id: NonNullable<StockMove.Line["incomingId"]>;
    readonly lineId: string;
  }>,
  usual: Location.LocationId,
  outputs: ReadonlyArray<Output>,
): ReadonlyArray<StockMove.Line> =>
  Array.map(outputs, ({ lineId, locationId = usual, ...output }) => ({
    ...output,
    kind: "production-output",
    sourceLineId: lineId,
    from: outside,
    to: { _tag: "Location", warehouseId, locationId },
    ...Option.match(
      Array.findFirst(expected, (each) => each.lineId === lineId),
      { onNone: () => ({}), onSome: (each) => ({ incomingId: each.id }) },
    ),
    // By-products are for nobody in particular.
    ...(lineId === id && bringsFor(origin)),
  }));

/** Refuses more moves than inventory posts at once. */
export const checkMoves = (moves: ReadonlyArray<StockMove.Line>): Checked<void> =>
  moves.length > StockRecord.maxLines
    ? Result.fail(
        violation("too-many-lines", "It moves more than can be posted at once: do it in parts"),
      )
    : Result.void;

type Posting = Option.Option<StockMove.PostingId>;

/** An order that something was done for. */
const advanced = (
  order: WorkOrder.WorkOrder,
  progress: WorkOrder.Progress,
  events: ReadonlyArray<Happened>,
): Decided<WorkOrder.WorkOrder> => ({
  next: revised(order, {
    status: order.status === "released" ? "in-progress" : order.status,
    progress: Option.some(progress),
  }),
  events,
});

/** What was taken, by line. */
const consumption = (
  order: WorkOrder.WorkOrder,
  wanted: ReadonlyArray<Wanted>,
  postingId: Posting,
) =>
  happened(WorkOrderEvent.Consumed, {
    ...WorkOrderEvent.payloadOf(order),
    postingId,
    lines: Array.map(wanted, ({ component: { id, variantId }, quantity }) => ({
      lineId: id,
      variantId,
      quantity,
    })),
  });

const takenOf = (wanted: ReadonlyArray<Wanted>) =>
  Array.map(wanted, ({ component: { id }, quantity }) => ({ lineId: id, quantity }));

/** Components were taken. */
export const consumed = (
  order: WorkOrder.WorkOrder,
  wanted: ReadonlyArray<Wanted>,
  postingId: Posting,
) => {
  const progress = progressOf(order);
  return advanced(
    order,
    { ...progress, components: withMore(progress.components, takenOf(wanted)) },
    [consumption(order, wanted, postingId)],
  );
};

/** Time was reported of an operation. */
export const reported = (
  order: WorkOrder.WorkOrder,
  { operations }: WorkOrder.Plan,
  { operation, minutes }: WorkOrder.ReportInput,
): Checked<Decided<WorkOrder.WorkOrder>> => {
  if (!Array.some(operations, ({ code }) => code === operation)) {
    return Result.fail(
      violation("unknown-operation", "The order has no such operation", { operation }),
    );
  }
  const progress = progressOf(order);
  const before = minutesOf(order, operation);
  const total = BigDecimal.sum(before, minutes);
  return BigDecimal.isNegative(total)
    ? Result.fail(
        violation("minutes", "That takes back more than was reported", {
          operation,
          reported: BigDecimal.format(before),
        }),
      )
    : Result.succeed(
        advanced(
          order,
          {
            ...progress,
            operations: [
              ...Array.filter(progress.operations, ({ code }) => code !== operation),
              { code: operation, minutes: total },
            ],
          },
          [
            happened(WorkOrderEvent.Reported, {
              ...WorkOrderEvent.payloadOf(order),
              operation,
              minutes,
            }),
          ],
        ),
      );
};

/** What was made at once. */
export interface Made {
  /** How much is good. */
  readonly good: BigDecimal.BigDecimal;
  /** How much is not. */
  readonly scrapped: BigDecimal.BigDecimal;
  readonly byProducts: ReadonlyArray<WorkOrderEvent.Line>;
  /** The components that were taken with it. */
  readonly wanted: ReadonlyArray<Wanted>;
}

/** Refuses to record that nothing was made. */
export const checkMade = ({
  lines = [],
  byProducts = [],
  scrapped,
}: WorkOrder.ProduceInput): Checked<void> =>
  Array.isReadonlyArrayNonEmpty([...lines, ...byProducts]) || scrapped !== undefined
    ? Result.void
    : Result.fail(violation("nothing-made", "It does not say what was made"));

/** Something was made. */
export const produced = (
  order: WorkOrder.WorkOrder,
  { good, scrapped, byProducts, wanted }: Made,
  postingId: Posting,
) => {
  const progress = progressOf(order);
  const { unit } = order.quantity;
  const some = {
    made: new Quantity.Quantity({ amount: good, unit }),
    scrapped: new Quantity.Quantity({ amount: scrapped, unit }),
  };
  return advanced(
    order,
    {
      ...progress,
      components: withMore(progress.components, takenOf(wanted)),
      made: plus(progress.made, some.made),
      scrapped: plus(progress.scrapped, some.scrapped),
      byProducts: withMore(
        progress.byProducts,
        Array.map(byProducts, ({ lineId, quantity }) => ({ lineId, quantity })),
      ),
    },
    [
      ...(Array.isReadonlyArrayNonEmpty(wanted) ? [consumption(order, wanted, postingId)] : []),
      happened(WorkOrderEvent.Produced, {
        ...WorkOrderEvent.payloadOf(order),
        postingId,
        ...some,
        byProducts,
      }),
    ],
  );
};

/** What an order cost is settled. */
export const closed = (
  order: WorkOrder.WorkOrder,
  mark: StockRecord.Mark,
): Decided<WorkOrder.WorkOrder> => ({
  next: revised(order, { status: "closed", closed: Option.some(mark) }),
  events: [happened(WorkOrderEvent.Closed, WorkOrderEvent.payloadOf(order))],
});

/** How many minutes were reported of an operation. */
export const minutesOf = (order: WorkOrder.WorkOrder, operation: string): BigDecimal.BigDecimal =>
  Option.match(
    Array.findFirst(progressOf(order).operations, ({ code }) => code === operation),
    { onNone: () => Decimal.zero, onSome: ({ minutes }) => minutes },
  );

/** Nothing more is made for an order. */
export const completed = (
  order: WorkOrder.WorkOrder,
  mark: StockRecord.Mark,
): Decided<WorkOrder.WorkOrder> => {
  const { made, scrapped } = progressOf(order);
  return {
    next: revised(order, { status: "completed", completed: Option.some(mark) }),
    events: [
      happened(WorkOrderEvent.Completed, {
        ...WorkOrderEvent.payloadOf(order),
        made,
        scrapped,
      }),
    ],
  };
};
