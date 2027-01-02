/** What the commands on an order decide. Nothing here reads or writes. */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import type * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import * as DimensionSet from "../../DimensionSet.js";
import type * as Audit from "../../Audit.js";
import * as BizError from "../../BizError.js";
import * as Decimal from "../../Decimal.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import * as Line from "../Line.js";
import * as SalesOrder from "../SalesOrder.js";
import * as SalesOrderEvent from "../SalesOrderEvent.js";
import { rescaled, shareOf } from "./amounts.js";
import * as Invoicing from "./invoicing.js";
import { type Decided, type Happened, happened } from "../../internal/service.js";
import { violation } from "./service.js";
import { fieldsOf } from "../../internal/copying.js";

type Order = SalesOrder.SalesOrder;
type Refused = Result.Result<never, BizError.BusinessRuleViolation>;

/** Every status of an order that was confirmed and is not over. */
export const active = ["confirmed", "on-hold", "in-fulfilment", "fulfilled"] as const;

/** The statuses of those with something still to fulfil. */
export const unfulfilled = ["confirmed", "on-hold", "in-fulfilment"] as const;

/** Whether any of a line was invoiced and not credited. */
export const isInvoiced = (order: Order, id: Line.LineId): boolean =>
  Invoicing.isSome(Invoicing.committedOf(order, id));

const refused = (...args: Parameters<typeof violation>): Refused => Result.fail(violation(...args));

const { isGreaterThan, isLessThan, subtract, sum } = BigDecimal;

/** An order with changes to it, and the status they give it. */
export const settled = (order: Order, changes: Partial<Order>): Order => {
  const next = { ...fieldsOf(order), ...changes };
  return new SalesOrder.SalesOrder({ ...next, status: SalesOrder.statusOf(next) });
};

/** Whether what is decided of an order fulfils the last of it. */
const isNewlyFulfilled = (order: Order, next: Order): boolean =>
  next.status === "fulfilled" && order.status !== "fulfilled" && order.status !== "closed";

/** What is decided of an order, with when the last of it was fulfilled, if that did it. */
export const dated = (order: Order, { next, events }: Decided<Order>, stamp: Audit.Stamp) => ({
  next: isNewlyFulfilled(order, next)
    ? settled(next, { fulfilled: Option.some({ ...stamp, reason: Option.none() }) })
    : next,
  events,
});

/** The order as it is next, with what happened: its last line's fulfilment included. */
export const decided = (
  order: Order,
  changes: Partial<Order>,
  eventsOf: (next: Order) => ReadonlyArray<Happened>,
): Decided<Order> => {
  const next = settled(order, changes);
  return {
    next,
    events: [
      ...eventsOf(next),
      ...(isNewlyFulfilled(order, next)
        ? [happened(SalesOrderEvent.Fulfilled, SalesOrderEvent.payloadOf(next))]
        : []),
    ],
  };
};

/** What tells the business to fulfil an order for the first time. */
const releasedEvents = (order: Order): ReadonlyArray<Happened> => {
  const dropped = Array.filter(order.lines, ({ kind }) => kind === "dropship");
  return [
    happened(SalesOrderEvent.Confirmed, SalesOrderEvent.fulfilmentOf(order)),
    ...(Array.isReadonlyArrayNonEmpty(dropped)
      ? [happened(SalesOrderEvent.DropshipRequested, SalesOrderEvent.fulfilmentOf(order, dropped))]
      : []),
  ];
};

/** What to say of an order that was held, or that nothing holds any more. */
const holdEvents = (before: Order, next: Order): ReadonlyArray<Happened> => {
  const wasHeld = SalesOrder.isHeld(before);
  const placed = Array.filter(
    next.holds,
    ({ id, released }) =>
      Option.isNone(released) && !Array.some(before.holds, (each) => each.id === id),
  );
  if (Array.isReadonlyArrayNonEmpty(placed)) {
    return [
      happened(SalesOrderEvent.Held, {
        ...SalesOrderEvent.payloadOf(next),
        kinds: Array.dedupe(Array.map(placed, ({ kind }) => kind)),
      }),
    ];
  }
  if (SalesOrder.isHeld(next)) return [];
  if (!before.isReleased) return releasedEvents(next);
  return wasHeld ? [happened(SalesOrderEvent.Released, SalesOrderEvent.fulfilmentOf(next))] : [];
};

/** An order with its holds changed, and so perhaps free to be fulfilled for the first time. */
const withHolds = (
  order: Order,
  changes: Partial<Order> & Pick<Order, "holds">,
  others: (next: Order) => ReadonlyArray<Happened> = () => [],
): Decided<Order> =>
  decided(
    order,
    { ...changes, isReleased: order.isReleased || !SalesOrder.isHeld(changes) },
    (next) => [...others(next), ...holdEvents(order, next)],
  );

/** Confirms a draft, with what holds it from the start. */
export const confirm = (
  order: Order,
  { at, by }: Audit.Stamp,
  holds: ReadonlyArray<SalesOrder.Hold>,
): Result.Result<Decided<Order>, BizError.BusinessRuleViolation> => {
  if (!Array.isReadonlyArrayNonEmpty(order.lines)) {
    return refused("no-lines", "There is nothing on it");
  }
  if (order.invoicing === "milestone" && !Array.isReadonlyArrayNonEmpty(order.milestones)) {
    return refused("no-milestones", "An order invoiced by milestones needs at least one");
  }
  return Result.succeed(
    withHolds(order, { confirmed: Option.some({ at, by, reason: Option.none() }), holds }),
  );
};

/** How much of a line was done in another system, in the line's unit. */
export interface CarriedLine {
  readonly fulfilled: BigDecimal.BigDecimal;
  readonly invoiced: BigDecimal.BigDecimal;
}

/** A line of which some was fulfilled in another system. Its price was agreed on there. */
const fulfilledBefore = (
  line: SalesOrder.OrderLine,
  fulfilled: BigDecimal.BigDecimal,
): SalesOrder.OrderLine =>
  new SalesOrder.OrderLine({
    ...fieldsOf(line),
    isFixed: true,
    approval: line.approval === "needed" ? "given" : line.approval,
    parts: Array.zipWith(line.parts, partsFor(line, fulfilled), (part, { quantity }) =>
      BigDecimal.isZero(quantity.amount)
        ? part
        : {
            ...part,
            picked: quantity.amount,
            shipped: quantity.amount,
            delivered: quantity.amount,
            carriedOver: quantity.amount,
          },
    ),
  });

/** What another system invoiced of an order, as an answered request; none when it invoiced nothing. */
const invoicedBefore = (
  lines: ReadonlyArray<SalesOrder.OrderLine>,
  done: ReadonlyArray<CarriedLine>,
  { id, requested, mode }: Carried,
): ReadonlyArray<SalesOrder.InvoiceRequest> => {
  const charges = Array.getSomes(
    Array.zipWith(lines, done, (line, { invoiced }) =>
      Option.map(Option.liftPredicate(invoiced, BigDecimal.isPositive), (quantity) => ({
        lineId: line.id,
        quantity,
        amount: shareOf(line.total, quantity, line.quantity.amount, mode),
      })),
    ),
  );
  return Array.isReadonlyArrayNonEmpty(charges)
    ? [{ id, status: "invoiced", requested, charges, reference: Option.none() }]
    : [];
};

/** What an order that is brought in is made with. */
export interface Carried {
  /** The id of the request that stands for what was invoiced. */
  readonly id: SalesOrder.InvoiceRequestId;
  /** Who brings it in, and when. */
  readonly requested: Audit.Stamp;
  /** When the customer agreed to it, which it is dated by here too. */
  readonly agreedAt: DateTime.Utc;
  readonly mode: Rounding.RoundingMode;
}

/** A draft as an order that another system had: confirmed, with what was done of each line. */
export const carriedOver = (
  order: Order,
  done: ReadonlyArray<CarriedLine>,
  carried: Carried,
): Result.Result<Decided<Order>, BizError.BusinessRuleViolation> => {
  if (order.invoicing === "milestone") {
    return refused(
      "milestones-not-carried",
      "An order invoiced by milestones can't be brought in: say when else it is invoiced",
    );
  }
  const lines = Array.zipWith(order.lines, done, (line, { fulfilled }) =>
    fulfilledBefore(line, fulfilled),
  );
  const next = settled(order, {
    lines,
    invoiceRequests: invoicedBefore(lines, done, carried),
    confirmed: Option.some({ ...carried.requested, at: carried.agreedAt, reason: Option.none() }),
    isReleased: true,
  });

  return Result.succeed({
    next,
    events: [happened(SalesOrderEvent.CarriedOver, SalesOrderEvent.fulfilmentOf(next))],
  });
};

/** Adds holds. */
export const hold = (order: Order, holds: ReadonlyArray<SalesOrder.Hold>): Decided<Order> =>
  withHolds(order, { holds: [...order.holds, ...holds] });

/** Releases a hold. The prices a `pricing` one was for are approved with it. */
export const release = (
  order: Order,
  id: SalesOrder.HoldId,
  stamp: Audit.Stamp,
): Result.Result<Decided<Order>, BizError.NotFound> =>
  Result.map(
    Result.fromOption(
      Array.findFirst(order.holds, (each) => each.id === id && Option.isNone(each.released)),
      () => new BizError.NotFound({ entity: "SalesHold", id }),
    ),
    ({ kind }) =>
      withHolds(order, {
        holds: Array.map(order.holds, (each) =>
          each.id === id ? { ...each, released: Option.some(stamp) } : each,
        ),
        ...(kind === "pricing" && {
          lines: Array.map(order.lines, (line) =>
            line.approval === "needed"
              ? new SalesOrder.OrderLine({ ...fieldsOf(line), approval: "given" })
              : line,
          ),
        }),
      }),
  );

/** What a line made anew starts with. */
export const untouched = {
  cancelled: Decimal.zero,
  returning: Decimal.zero,
  returned: Decimal.zero,
  exchanged: Decimal.zero,
};

const scaled = new Rounding.RoundingPolicy({ mode: "half-even", scale: 12 });

/** A line's parts for another quantity of it. */
const partsFor = (
  { parts, quantity }: SalesOrder.OrderLine,
  to: BigDecimal.BigDecimal,
): ReadonlyArray<SalesOrder.Part> =>
  Array.map(parts, (part) => ({
    ...part,
    quantity: new Quantity.Quantity({
      ...fieldsOf(part.quantity),
      amount: Option.getOrElse(
        Decimal.divide(BigDecimal.multiply(part.quantity.amount, to), quantity.amount, scaled),
        () => Decimal.zero,
      ),
    }),
  }));

/**
 * Lines with new amounts, each keeping what was done of it; `cancelled` says
 * that a lower quantity was cancelled rather than ordered in error.
 */
export const merged = (
  before: ReadonlyArray<SalesOrder.OrderLine>,
  lines: ReadonlyArray<Line.Line>,
  isCancelled = false,
): ReadonlyArray<SalesOrder.OrderLine> =>
  Array.flatMap(lines, (line) =>
    Array.map(
      Array.filter(before, ({ id }) => id === line.id),
      (was) => {
        const { amount } = line.quantity;
        return new SalesOrder.OrderLine({
          ...fieldsOf(was),
          ...fieldsOf(line),
          parts: BigDecimal.equals(amount, was.quantity.amount) ? was.parts : partsFor(was, amount),
          cancelled: isCancelled
            ? sum(was.cancelled, subtract(was.quantity.amount, amount))
            : was.cancelled,
        });
      },
    ),
  );

/** Why a line may not have as little on it as it does. */
const problemOf = (
  order: Order,
  line: SalesOrder.OrderLine,
): Option.Option<BizError.BusinessRuleViolation> => {
  const details = { lineId: line.id };
  const isBelowDone = Array.some(line.parts, ({ quantity, shipped, delivered }) =>
    isLessThan(quantity.amount, BigDecimal.max(shipped, delivered)),
  );
  if (isBelowDone) {
    return Option.some(
      violation("already-fulfilled", "More than that was shipped or delivered", details),
    );
  }
  const committed = Invoicing.committedOf(order, line.id);
  return isGreaterThan(committed.quantity, line.quantity.amount) ||
    isGreaterThan(committed.amount, line.total.amount)
    ? Option.some(violation("credit-first", "More than that is invoiced: credit it first", details))
    : Option.none();
};

/** Refuses lines with less on them than was shipped, invoiced or came back already. */
export const checkFloors = (
  order: Order,
  lines: ReadonlyArray<SalesOrder.OrderLine>,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Option.match(Array.head(Array.getSomes(Array.map(lines, (line) => problemOf(order, line)))), {
    onNone: () => Result.void,
    onSome: Result.fail,
  });

const upTo = {
  kit: new Rounding.RoundingPolicy({ mode: "ceil", scale: 0 }),
  other: new Rounding.RoundingPolicy({ mode: "ceil", scale: 6 }),
};

/** How much of a line was begun: what cannot be cancelled any more, whole kits for a kit. */
const begunOf = ({ kind, parts, quantity }: SalesOrder.OrderLine): BigDecimal.BigDecimal =>
  Array.reduce(parts, Decimal.zero, (most, part) =>
    BigDecimal.max(
      most,
      Option.getOrElse(
        Decimal.divide(
          BigDecimal.multiply(BigDecimal.max(part.shipped, part.delivered), quantity.amount),
          part.quantity.amount,
          kind === "kit" ? upTo.kit : upTo.other,
        ),
        () => Decimal.zero,
      ),
    ),
  );

/** The quantities to cancel of each line: those asked for, or whatever was not begun. */
export const cancellable = (
  order: Order,
  wanted: Option.Option<ReadonlyArray<SalesOrder.LineQuantity>>,
): Result.Result<
  ReadonlyArray<SalesOrder.LineQuantity>,
  BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError
> => {
  const quantities = Option.getOrElse(wanted, () =>
    Array.filter(
      Array.map(order.lines, (line) => ({
        lineId: line.id,
        quantity: subtract(line.quantity.amount, begunOf(line)),
      })),
      ({ quantity }) => BigDecimal.isPositive(quantity),
    ),
  );
  if (!Array.isReadonlyArrayNonEmpty(quantities)) {
    return refused("nothing-to-cancel", "All of it was fulfilled or cancelled");
  }
  const unknown = Array.findFirst(
    quantities,
    ({ lineId }) => !Array.some(order.lines, ({ id }) => id === lineId),
  );
  if (Option.isSome(unknown)) {
    return Result.fail(new BizError.NotFound({ entity: "SalesLine", id: unknown.value.lineId }));
  }
  const isTooMuch = Array.some(order.lines, ({ id, quantity }) =>
    isGreaterThan(quantityOf(quantities, id), quantity.amount),
  );
  return isTooMuch
    ? refused("nothing-to-cancel", "There is less than that left to cancel")
    : Result.succeed(quantities);
};

/** How much of a line some quantities are for. */
export const quantityOf = (
  quantities: ReadonlyArray<SalesOrder.LineQuantity>,
  id: Line.LineId,
): BigDecimal.BigDecimal =>
  BigDecimal.sumAll(
    Array.map(
      Array.filter(quantities, ({ lineId }) => lineId === id),
      ({ quantity }) => quantity,
    ),
  );

/** An order's lines at the prices agreed on, less some quantities. */
export const reduced = (
  { lines }: Order,
  quantities: ReadonlyArray<SalesOrder.LineQuantity>,
  mode: Rounding.RoundingMode,
): ReadonlyArray<Line.Line> =>
  Array.map(lines, (line) => {
    const { amount } = line.quantity;
    const left = subtract(amount, quantityOf(quantities, line.id));
    return new Line.Line({
      ...fieldsOf(line),
      ...rescaled(line, amount, left, mode),
      quantity: new Quantity.Quantity({ ...fieldsOf(line.quantity), amount: left }),
    });
  });

const textOf = ({ quantity }: Pick<Line.Line, "quantity">) =>
  `${BigDecimal.format(quantity.amount)} ${quantity.unit}`;

/** What of a line an amendment records. */
const lineFacts = (line: SalesOrder.OrderLine) => ({
  quantity: Option.some(textOf(line)),
  unitPrice: Option.some(BigDecimal.format(line.unitPrice.amount)),
  requestedOn: line.requestedOn,
  note: line.note,
  dimensions: Option.liftPredicate(DimensionSet.keyOf(line.dimensions), String.isNonEmpty),
});

/** What of an order an amendment records. */
const orderFacts = (order: Order) => ({
  customerReference: order.customerReference,
  requestedOn: order.requestedOn,
  warehouseId: order.warehouseId,
  shippingMethod: order.shippingMethod,
  shouldShipComplete: Option.some(`${order.shouldShipComplete}`),
});

const differences = <Facts extends Readonly<Record<string, Option.Option<string>>>>(
  lineId: SalesOrder.Change["lineId"],
  before: Facts,
  after: Facts,
): ReadonlyArray<SalesOrder.Change> =>
  Array.flatMap(Record.toEntries(after), ([field, to]) => {
    const from = Option.flatten(Record.get(before, field));
    return Equal.equals(from, to) ? [] : [{ lineId, field, from, to }];
  });

/** What is different between an order and what it is to be. */
const changesOf = (before: Order, after: Order): ReadonlyArray<SalesOrder.Change> => [
  ...differences(Option.none(), orderFacts(before), orderFacts(after)),
  ...Array.flatMap(after.lines, (line) =>
    Option.match(
      Array.findFirst(before.lines, ({ id }) => id === line.id),
      {
        onNone: () => [
          {
            lineId: Option.some(line.id),
            field: "line",
            from: Option.none(),
            to: Option.some(`${textOf(line)} ${line.description}`),
          },
        ],
        onSome: (was) => differences(Option.some(line.id), lineFacts(was), lineFacts(line)),
      },
    ),
  ),
];

/** An order after a change to it since it was confirmed, which the business hears of if it is fulfilling it. */
export const amended = (
  order: Order,
  changes: Partial<Order>,
  {
    made,
    reason,
    holds = [],
  }: {
    readonly made: Audit.Stamp;
    readonly reason: Option.Option<string>;
    readonly holds?: ReadonlyArray<SalesOrder.Hold>;
  },
): Decided<Order> => {
  const recorded = changesOf(order, settled(order, changes));
  if (!Array.isReadonlyArrayNonEmpty(recorded)) return { next: order, events: [] };
  return withHolds(
    order,
    {
      ...changes,
      holds: [...order.holds, ...holds],
      amendments: [
        ...order.amendments,
        { revision: order.amendments.length + 2, made, reason, changes: recorded },
      ],
    },
    (next) => [
      order.isReleased
        ? happened(SalesOrderEvent.Amended, SalesOrderEvent.fulfilmentOf(next))
        : happened(SalesOrderEvent.Updated, SalesOrderEvent.payloadOf(next)),
    ],
  );
};

/** An order with some quantities cancelled: as a whole, when nothing is left of any line. */
export const cancelled = (
  order: Order,
  changes: Pick<Order, "lines" | "totals">,
  made: Audit.Stamp,
  reason: Option.Option<string>,
): Decided<Order> =>
  Array.every(changes.lines, ({ quantity }) => BigDecimal.isZero(quantity.amount))
    ? decided(order, { ...changes, cancelled: Option.some({ ...made, reason }) }, (next) => [
        happened(SalesOrderEvent.Cancelled, SalesOrderEvent.payloadOf(next)),
      ])
    : amended(order, changes, { made, reason });

const added = (
  part: SalesOrder.Part,
  stage: "picked" | "shipped" | "delivered",
  by: BigDecimal.BigDecimal,
): SalesOrder.Part => {
  const total = sum(part[stage], by);
  return Match.value(stage).pipe(
    Match.when("picked", () => ({ ...part, picked: total })),
    Match.when("shipped", () => ({
      ...part,
      reserved: BigDecimal.max(subtract(part.reserved, by), Decimal.zero),
      picked: BigDecimal.max(part.picked, total),
      shipped: total,
    })),
    Match.when("delivered", () => ({
      ...part,
      reserved: BigDecimal.max(
        subtract(part.reserved, BigDecimal.max(subtract(total, part.shipped), Decimal.zero)),
        Decimal.zero,
      ),
      picked: BigDecimal.max(part.picked, total),
      shipped: BigDecimal.max(part.shipped, total),
      delivered: total,
    })),
    Match.exhaustive,
  );
};

/** A part after a movement of it. */
const moved = (part: SalesOrder.Part, { kind, quantity }: SalesOrder.Movement): SalesOrder.Part => {
  if (kind === "reserved") return { ...part, reserved: sum(part.reserved, quantity) };
  return kind === "released"
    ? { ...part, reserved: BigDecimal.max(subtract(part.reserved, quantity), Decimal.zero) }
    : added(part, kind, quantity);
};

/** Whether no more of a part was moved than there is of it, in the stage it was moved to. */
const isWithin = (part: SalesOrder.Part, kind: SalesOrder.Movement["kind"]) =>
  // Giving stock back is always right, even when a cancellation left too much of it.
  kind === "released" ||
  BigDecimal.isLessThanOrEqualTo(
    kind === "reserved" ? sum(part.reserved, part.shipped) : part[kind],
    part.quantity.amount,
  );

/** A line after a movement of one of its parts. */
const lineMoved = (
  line: SalesOrder.OrderLine,
  movement: SalesOrder.Movement,
): Result.Result<
  SalesOrder.OrderLine,
  BizError.BusinessRuleViolation | BizError.ValidationError
> => {
  const { variantId } = movement;
  const details = { lineId: line.id };
  const index = Array.findFirstIndex(line.parts, (part) =>
    variantId === undefined ? line.parts.length === 1 : Option.contains(part.variantId, variantId),
  );
  const found = Option.flatMap(index, (at) =>
    Option.map(Array.get(line.parts, at), (part) => ({ at, part: moved(part, movement) })),
  );
  if (Option.isNone(found)) {
    return Result.fail(BizError.invalid(["variantId"], "Not something the line ships"));
  }
  const { at, part } = found.value;
  if (!isWithin(part, movement.kind)) {
    return refused("more-than-ordered", "That is more than was ordered", details);
  }
  return Result.succeed(
    new SalesOrder.OrderLine({
      ...fieldsOf(line),
      parts: Array.map(line.parts, (each, position) => (position === at ? part : each)),
    }),
  );
};

type Moved = Result.Result<
  ReadonlyArray<SalesOrder.OrderLine>,
  BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError
>;

const linesMoved = (
  lines: ReadonlyArray<SalesOrder.OrderLine>,
  movement: SalesOrder.Movement,
): Moved =>
  Result.gen(function* () {
    const line = yield* Result.fromOption(
      Array.findFirst(lines, ({ id }) => id === movement.lineId),
      () => new BizError.NotFound({ entity: "SalesLine", id: movement.lineId }),
    );
    const next = yield* lineMoved(line, movement);

    return Array.map(lines, (each) => (each.id === next.id ? next : each));
  });

/** An order after some movements, in turn. */
export const progressed = (
  order: Order,
  movements: ReadonlyArray<SalesOrder.Movement>,
): Result.Result<
  Decided<Order>,
  BizError.NotFound | BizError.BusinessRuleViolation | BizError.ValidationError
> =>
  Result.map(
    Array.reduce<SalesOrder.Movement, Moved>(
      movements,
      Result.succeed(order.lines),
      (moving, movement) => Result.flatMap(moving, (lines) => linesMoved(lines, movement)),
    ),
    (lines) =>
      decided(order, { lines }, (next) => [
        happened(SalesOrderEvent.Progressed, {
          ...SalesOrderEvent.payloadOf(next),
          status: next.status,
        }),
      ]),
  );

/** The movement that says some of a service was done. */
export const serviceMovement = (
  { id, kind }: SalesOrder.OrderLine,
  quantity: BigDecimal.BigDecimal,
): Result.Result<SalesOrder.Movement, BizError.ValidationError> =>
  kind === "service"
    ? Result.succeed({ kind: "delivered", lineId: id, quantity })
    : Result.fail(BizError.invalid(["lineId"], "Goods are shipped: only a service is said done"));
