/**
 * What a warehouse is to make and buy, from a snapshot of all that bears on
 * it. It asks which days are worked, and reads nothing else.
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Graph from "effect/Graph";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Audit from "../../Audit.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import type * as Product from "../../catalogue/Product.js";
import * as Unit from "../../catalogue/Unit.js";
import * as Decimal from "../../Decimal.js";
import type * as ReplenishmentRule from "../../inventory/ReplenishmentRule.js";
import * as Quantity from "../../Quantity.js";
import * as Rounding from "../../Rounding.js";
import type * as BillOfMaterials from "../BillOfMaterials.js";
import type * as Forecast from "../Forecast.js";
import * as LotSize from "../LotSize.js";
import type * as PlanningRun from "../PlanningRun.js";
import type * as Routing from "../Routing.js";
import type * as WorkOrder from "../WorkOrder.js";
import * as Exploding from "./explosion.js";
import * as Netting from "./netting.js";
import * as Ordering from "./ordering.js";
import * as Demand from "./demand.js";
import * as Recipes from "./recipes.js";
import * as Revisions from "./revisions.js";
import * as Routings from "./routing.js";
import * as Rules from "./rules.js";
import * as Scheduling from "./scheduling.js";
import { violation } from "./violation.js";

/** All that bears on the plan of a warehouse. */
export interface Snapshot extends Pick<Recipes.Recipes, "products" | "units"> {
  /** The day it is. */
  readonly today: CalendarDate.CalendarDate;
  /** What is there of each variant, in its own unit: none of what is left out. */
  readonly onHand: HashMap.HashMap<Product.VariantId, BigDecimal.BigDecimal>;
  /** What is promised and has not left. */
  readonly needs: ReadonlyArray<Netting.Need>;
  /** What is thought to be sold in the periods that are not over. */
  readonly forecasts: ReadonlyArray<Forecast.Forecast>;
  /** All that customers ordered for a day of those periods, whether or not it has left. */
  readonly sold: ReadonlyArray<Demand.Sold>;
  /** What is ordered and has not come. */
  readonly supplies: ReadonlyArray<Netting.Supply>;
  /** The planned work orders that stay as they are, so none of planning's own: inventory knows nothing of them yet. */
  readonly orders: ReadonlyArray<WorkOrder.WorkOrder>;
  /** How much there is to be of some variants whatever is promised, and how more is got. */
  readonly rules: ReadonlyArray<ReplenishmentRule.ReplenishmentRule>;
  /** How much of some variants is got at once. */
  readonly lotSizes: ReadonlyArray<LotSize.LotSize>;
  /** The company's active bills of all these variants, down to what is bought, and any that the orders name. */
  readonly bills: ReadonlyArray<BillOfMaterials.BillOfMaterials>;
  /** The company's active routings of them, and any that the orders name. */
  readonly routings: ReadonlyArray<Routing.Routing>;
  readonly centres: Routings.Centres;
  /** How many days buying each variant takes: none where it is not said. */
  readonly leadTimes: HashMap.HashMap<Product.VariantId, number>;
}

/** A line of a plan, before it is kept. */
export type Line = Pick<PlanningRun.PlanLine, keyof typeof PlanningRun.plannedFields>;

/** Something to be made, and how it was settled to make it, if it was. */
interface Job extends Partial<
  Pick<WorkOrder.WorkOrder, "billOfMaterialsId" | "routingId" | "choices">
> {
  readonly product: Product.Product;
  readonly variantId: Product.VariantId;
  readonly quantity: Quantity.Quantity;
}

/** What some of the plan says, and what it takes of stock itself. */
interface Found {
  readonly lines: ReadonlyArray<Line>;
  readonly takes: ReadonlyArray<Netting.Need>;
}

/** The days that the work on something takes. */
type Time = Pick<Scheduling.Scheduled, "startsOn" | "endsOn" | "operations">;

/** How many lines of each kind there are. */
export const countsOf = (lines: ReadonlyArray<Line>): PlanningRun.Counts => {
  const of = (kind: PlanningRun.Kind) => Array.countBy(lines, (line) => line.kind === kind);
  return {
    make: of("make"),
    buy: of("buy"),
    expedite: of("expedite"),
    defer: of("defer"),
    cancel: of("cancel"),
    unplanned: of("unplanned"),
    late: Array.countBy(lines, ({ isLate }) => isLate),
  };
};

/** What is known once some of the variants were gone through. */
interface Progress {
  readonly lines: ReadonlyArray<Line>;
  readonly needs: HashMap.HashMap<Product.VariantId, ReadonlyArray<Netting.Need>>;
}

/** Needs by variant, with some more. */
const noted = (needs: Progress["needs"], more: ReadonlyArray<Netting.Need>): Progress["needs"] =>
  Array.reduce(more, needs, (so, need) =>
    HashMap.modifyAt(so, need.variantId, (each) =>
      Option.some(
        Array.append(
          Option.getOrElse(each, () => []),
          need,
        ),
      ),
    ),
  );

const nothing: Found = { lines: [], takes: [] };

const both = (self: Found, that: Found): Found => ({
  lines: [...self.lines, ...that.lines],
  takes: [...self.takes, ...that.takes],
});

/** What a line says unless it says otherwise. */
const plain = {
  dueOn: Option.none(),
  neededOn: Option.none(),
  isLate: false,
  billOfMaterialsId: Option.none(),
  supply: Option.none(),
  reason: Option.none(),
} satisfies Partial<Line>;

/** The soonest first, and in the order that they were found on a day. */
const Urgency = Order.mapInput(Order.String, ({ actBy }: Line): string => actBy);

const byVariant = <A extends { readonly variantId: Product.VariantId }>(
  items: ReadonlyArray<A>,
) => {
  const groups = Array.groupBy(items, ({ variantId }): string => variantId);
  return (variantId: Product.VariantId): ReadonlyArray<A> => groups[variantId] ?? [];
};

/**
 * The variants, each after all that it may go into, so that all that needs one
 * is known when its turn comes. It refuses bills by which something is part of
 * itself.
 */
const inOrder = ({
  products,
  bills,
  orders,
  today,
}: Snapshot): Result.Result<ReadonlyArray<Product.VariantId>, BizError.BusinessRuleViolation> => {
  const named = Array.getSomes(Array.map(orders, ({ billOfMaterialsId }) => billOfMaterialsId));
  const isUsed = (bill: BillOfMaterials.BillOfMaterials) =>
    Rules.isStillUsed(bill, Option.some(today)) || Array.contains(named, bill.id);
  const graph = Graph.directed<Product.VariantId, null>((mutable) => {
    const nodes = HashMap.map(products, (_, id) => Graph.addNode(mutable, id));
    Array.forEach(Array.filter(bills, isUsed), (bill) => {
      Array.forEach(Rules.usedBy(bill), (used) => {
        const ends = Option.all([HashMap.get(nodes, bill.variantId), HashMap.get(nodes, used)]);
        if (Option.isSome(ends)) Graph.addEdge(mutable, ends.value[0], ends.value[1], null);
      });
    });
  });
  if (Graph.isAcyclic(graph)) {
    return Result.succeed(Array.fromIterable(Graph.values(Graph.topo(graph))));
  }
  const round = Array.findFirst(
    Graph.stronglyConnectedComponents(graph),
    ({ length }) => length > 1,
  ).pipe(
    Option.flatMap(Array.head),
    Option.flatMap((index) => Graph.getNode(graph, index)),
  );
  return Result.fail(
    Option.match(round, {
      onNone: () => violation("cycle", "Something would be part of itself"),
      onSome: Rules.cycle,
    }),
  );
};

/** What is said of something that is already ordered, when it is not to come on the day that it is needed. */
const message = (
  { variantId, quantity, expectedOn, source }: Netting.Supply,
  neededOn: Option.Option<CalendarDate.CalendarDate>,
  { id: productId, baseUnit: unit }: Product.Product,
  today: CalendarDate.CalendarDate,
): ReadonlyArray<Line> => {
  // What is left over from making something else comes when that does.
  if (source.kind === "work-order" && source.lineId !== source.documentId) return [];
  const expected = Option.map(expectedOn, (day) => Netting.later(day, today));
  const kind = Match.value(Option.all([neededOn, expected])).pipe(
    Match.when(Option.isNone, () =>
      Option.isNone(neededOn) ? Option.some("cancel" as const) : Option.none(),
    ),
    Match.orElse(({ value: [needed, due] }) => {
      if (needed === due) return Option.none();
      return Option.some(needed < due ? ("expedite" as const) : ("defer" as const));
    }),
  );
  const days = Array.getSomes([neededOn, expected]);
  return Array.map(Option.toArray(kind), (each) => ({
    ...plain,
    kind: each,
    variantId,
    productId,
    quantity: new Quantity.Quantity({ amount: quantity, unit }),
    actBy: Array.isReadonlyArrayNonEmpty(days) ? Array.min(days, Order.String) : today,
    dueOn: expectedOn,
    neededOn,
    supply: Option.some(source),
  }));
};

/** A line with the reason in place of what can't be planned, so that it stops nothing else. */
const unplanned =
  (
    { product, variantId, quantity }: Job,
    neededOn: CalendarDate.CalendarDate,
    supply: Line["supply"] = Option.none(),
  ) =>
  ({ code }: BizError.BusinessRuleViolation): Effect.Effect<Found> =>
    Effect.succeed({
      takes: [],
      lines: [
        {
          ...plain,
          kind: "unplanned",
          variantId,
          productId: product.id,
          quantity,
          actBy: neededOn,
          neededOn: Option.some(neededOn),
          supply,
          reason: Option.some(code),
        },
      ],
    });

/**
 * What to make and buy for all that is promised, and what of that which is
 * already ordered is to come sooner, later or not at all.
 *
 * It goes through the variants from what nothing else takes down to what is
 * bought. What is made is started as late as it can be, and its components are
 * needed by the day that the operation which takes them starts.
 */
export const plan = Effect.fnUntraced(function* (
  snapshot: Snapshot,
  isWorked: Scheduling.IsWorked,
) {
  const { today, products, units, centres } = snapshot;
  const suppliesOf = byVariant(snapshot.supplies);
  const rulesOf = byVariant(snapshot.rules);
  const forecastsOf = byVariant(snapshot.forecasts);
  const soldOf = byVariant(snapshot.sold);
  const lotSizesOf = byVariant(snapshot.lotSizes);
  const ordersOf = byVariant(snapshot.orders);
  const billsOf = byVariant(snapshot.bills);
  const routingsOf = byVariant(snapshot.routings);
  const made = Array.dedupe(Array.map(snapshot.bills, ({ variantId }) => variantId));

  const known = MutableHashMap.empty<CalendarDate.CalendarDate, Recipes.Recipes["bills"]>();
  /** The bills in effect on a day. */
  const billsOn = (day: CalendarDate.CalendarDate): Recipes.Recipes["bills"] =>
    Option.getOrElse(MutableHashMap.get(known, day), () => {
      const bills = HashMap.fromIterable(
        Array.flatMap(made, (variantId) =>
          Array.map(
            Option.toArray(Revisions.inEffect(billsOf(variantId), day)),
            (bill) => [variantId, bill] as const,
          ),
        ),
      );
      MutableHashMap.set(known, day, bills);
      return bills;
    });

  /** The days that the work on something takes, on from a day or back from it. */
  const timeOf = Effect.fnUntraced(function* (
    { variantId, quantity, routingId = Option.none() }: Job,
    day: CalendarDate.CalendarDate,
    direction: Scheduling.Making["direction"],
  ) {
    const found = Option.match(routingId, {
      onNone: () => Revisions.inEffect(routingsOf(variantId), day),
      onSome: (id) => Array.findFirst(routingsOf(variantId), (each) => each.id === id),
    });
    if (Option.isNone(found)) {
      const time: Time = { startsOn: day, endsOn: day, operations: [] };
      return time;
    }
    const routing = found.value;
    const times = yield* Effect.fromResult(
      Routings.timesMade({ products, units }, routing, quantity),
    );
    const time: Time = yield* Scheduling.schedule(
      { routing, times, day, direction },
      centres,
      isWorked,
    );

    return time;
  });

  /** What making something takes of stock, each by the day that its operation starts, and the bill it goes by. */
  const takenBy = (
    { variantId, quantity, billOfMaterialsId = Option.none(), choices = [] }: Job,
    { startsOn, operations }: Time,
  ) =>
    Result.gen(function* () {
      const bills = billsOn(startsOn);
      const bill = yield* Result.fromOption(
        Option.match(billOfMaterialsId, {
          onNone: () => HashMap.get(bills, variantId),
          onSome: (id) => Array.findFirst(billsOf(variantId), (each) => each.id === id),
        }),
        () => violation("no-bill", "Nothing says what it is made from on that day", { variantId }),
      );
      yield* Ordering.checkOrdered(bill);
      const { lines } = yield* Exploding.explode(
        { bills: HashMap.set(bills, variantId, bill), products, units },
        bill,
        { quantity, choices, depth: "one" },
        startsOn,
      );
      const startOf = (componentId: BillOfMaterials.ComponentId) =>
        Array.findFirst(bill.components, ({ id }) => id === componentId).pipe(
          Option.flatMap(({ operation }) => operation),
          Option.flatMap((code) =>
            Array.findFirst(operations, ({ operation }) => operation.code === code),
          ),
          Option.match({ onNone: () => startsOn, onSome: (step) => step.startsOn }),
        );

      return {
        bill,
        takes: Array.map(
          // What goes into a phantom is listed after it.
          Array.filter(lines, ({ isPhantom }) => !isPhantom),
          ({ path, variantId: used, quantity: taken }): Netting.Need => ({
            variantId: used,
            quantity: taken.amount,
            on: Option.some(startOf(Array.headNonEmpty(path))),
          }),
        ),
      };
    });

  const toMake = Effect.fnUntraced(function* (job: Job, neededOn: CalendarDate.CalendarDate) {
    // A rule may say to make it all the same, and no work order would be taken for it.
    yield* Effect.fromResult(Rules.checkMade(products, units, job));
    const last = yield* timeOf(job, neededOn, -1);
    const time = last.startsOn < today ? yield* timeOf(job, today, 1) : last;
    const { bill, takes } = yield* Effect.fromResult(takenBy(job, time));
    const found: Found = {
      takes,
      lines: [
        {
          ...plain,
          kind: "make",
          variantId: job.variantId,
          productId: job.product.id,
          quantity: job.quantity,
          actBy: time.startsOn,
          dueOn: Option.some(time.endsOn),
          neededOn: Option.some(neededOn),
          isLate: time.endsOn > neededOn,
          billOfMaterialsId: Option.some(bill.id),
        },
      ],
    };

    return found;
  });

  const toBuy = (
    { product, variantId, quantity }: Job,
    neededOn: CalendarDate.CalendarDate,
  ): Result.Result<Found, BizError.BusinessRuleViolation> => {
    if (!product.isPurchasable || Audit.isArchived(product)) {
      return Result.fail(violation("no-source", "It is neither made nor bought", { variantId }));
    }
    const days = Option.getOrElse(HashMap.get(snapshot.leadTimes, variantId), () => 0);
    const actBy = Netting.later(CalendarDate.addDays(neededOn, -days), today);
    const dueOn = CalendarDate.addDays(actBy, days);
    return Result.succeed({
      takes: [],
      lines: [
        {
          ...plain,
          kind: "buy",
          variantId,
          productId: product.id,
          quantity,
          actBy,
          dueOn: Option.some(dueOn),
          neededOn: Option.some(neededOn),
          isLate: dueOn > neededOn,
        },
      ],
    });
  };

  const isMade = (product: Product.Product, variantId: Product.VariantId): boolean =>
    Option.match(Array.head(rulesOf(variantId)), {
      onNone: () =>
        product.isManufacturable &&
        Array.some(billsOf(variantId), (bill) => Rules.isStillUsed(bill, Option.some(today))),
      onSome: ({ route }) => route === "make",
    });

  /**
   * Whether the sales orders that take it have it made: it was configured for a
   * customer, goes into nothing else, is not forecast, and no rule keeps some of it.
   */
  const isMadeToOrder = (
    product: Product.Product,
    variantId: Product.VariantId,
    needs: ReadonlyArray<Netting.Need>,
  ): boolean =>
    isMade(product, variantId) &&
    Array.every(needs, ({ isSold = false }) => isSold) &&
    !Array.isReadonlyArrayNonEmpty(rulesOf(variantId)) &&
    Array.some(
      product.variants,
      ({ id, configuration }) => id === variantId && Option.isSome(configuration),
    );

  /** What a planned order is to bring, and what it takes. */
  const planOrder = Effect.fnUntraced(function* (
    product: Product.Product,
    { id, variantId, quantity, startsOn, dueOn, ...settled }: WorkOrder.WorkOrder,
  ) {
    const wanted = yield* Effect.fromResult(
      Recipes.inOwnUnit({ products, units }, variantId, quantity),
    );
    const own = yield* Effect.fromResult(Exploding.counted(units, product, wanted, "ceil"));
    const source: PlanningRun.Supply = { kind: "work-order", documentId: id, lineId: id };
    const job: Job = { ...settled, product, variantId, quantity: own };
    const start = Netting.later(startsOn, today);
    const found = yield* timeOf(job, start, 1).pipe(
      Effect.flatMap((time) => Effect.fromResult(takenBy(job, time))),
      Effect.map(({ takes }): Found => ({ lines: [], takes })),
      Effect.catchTag("BusinessRuleViolation", unplanned(job, start, Option.some(source))),
    );
    const supply: Netting.Supply = {
      variantId,
      quantity: own.amount,
      expectedOn: Option.some(dueOn),
      source,
    };

    return { found, supply };
  });

  /** What to do about one variant, once all that takes it is known. */
  const planVariant = Effect.fnUntraced(function* (
    product: Product.Product,
    variantId: Product.VariantId,
    needs: ReadonlyArray<Netting.Need>,
  ) {
    const orders = yield* Effect.forEach(
      ordersOf(variantId),
      (order) => planOrder(product, order),
      { concurrency: 1 },
    );
    const taken = Array.reduce(orders, nothing, (so, { found }) => both(so, found));
    if (product.kind !== "stocked") return taken;
    const { baseUnit: unit } = product;
    const { decimals: scale } = yield* Effect.fromResult(Unit.definitionOf(units, unit));
    const policy = new Rounding.RoundingPolicy({ mode: "ceil", scale });
    /** What is got of an amount: one lot of just that, unless a lot size says otherwise. */
    const lotsOf = (amount: BigDecimal.BigDecimal) => {
      const own = Rounding.round(amount, policy);
      return Option.match(Array.head(lotSizesOf(variantId)), {
        onNone: () => Option.some(Array.of(own)),
        onSome: (each) => LotSize.lotsOf(each.policy, own),
      });
    };
    const wanted = [...needs, ...Demand.expected(forecastsOf(variantId), soldOf(variantId), today)];
    const { shortages, used, unused } = Netting.net(
      {
        onHand: Option.getOrElse(HashMap.get(snapshot.onHand, variantId), () => Decimal.zero),
        needs: wanted,
        supplies: [...suppliesOf(variantId), ...Array.map(orders, ({ supply }) => supply)],
        rule: Array.head(rulesOf(variantId)),
      },
      today,
      (amount) =>
        Option.match(lotsOf(amount), {
          onNone: () => Rounding.round(amount, policy),
          onSome: BigDecimal.sumAll,
        }),
    );
    const messages = [
      ...Array.flatMap(used, ({ supply, neededOn }) =>
        message(supply, Option.some(neededOn), product, today),
      ),
      ...Array.flatMap(unused, (supply) => message(supply, Option.none(), product, today)),
    ];
    const result = both(taken, { lines: messages, takes: [] });
    if (isMadeToOrder(product, variantId, wanted)) return result;
    const isMadeHere = isMade(product, variantId);
    const get = (amount: BigDecimal.BigDecimal, neededOn: CalendarDate.CalendarDate) => {
      const job: Job = { product, variantId, quantity: new Quantity.Quantity({ amount, unit }) };
      return (isMadeHere ? toMake(job, neededOn) : Effect.fromResult(toBuy(job, neededOn))).pipe(
        Effect.catchTag("BusinessRuleViolation", unplanned(job, neededOn)),
      );
    };
    const got = yield* Effect.forEach(
      shortages,
      ({ quantity: amount, neededOn }) =>
        Option.match(lotsOf(amount), {
          onNone: () => {
            const quantity = new Quantity.Quantity({ amount, unit });
            return Effect.map(
              unplanned(
                { product, variantId, quantity },
                neededOn,
              )(violation("too-many-lots", "It takes too many lots of the size that is set")),
              Array.of<Found>,
            );
          },
          onSome: (lots) => Effect.forEach(lots, (each) => get(each, neededOn), { concurrency: 1 }),
        }),
      { concurrency: 1 },
    );

    return Array.reduce(Array.flatten(got), result, both);
  });

  const variants = yield* Effect.fromResult(inOrder(snapshot));
  const start: Progress = { lines: [], needs: noted(HashMap.empty(), snapshot.needs) };
  const { lines } = yield* Effect.reduce(
    variants,
    () => start,
    Effect.fnUntraced(function* (so, variantId) {
      const product = yield* Effect.fromResult(Rules.productIn(products, variantId));
      const needs = Option.getOrElse(HashMap.get(so.needs, variantId), () => []);
      const found = yield* planVariant(product, variantId, needs);
      const next: Progress = {
        lines: [...so.lines, ...found.lines],
        needs: noted(so.needs, found.takes),
      };

      return next;
    }),
  );

  return Array.sort(lines, Urgency);
});
