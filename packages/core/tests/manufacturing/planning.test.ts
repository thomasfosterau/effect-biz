/** Unit: what a warehouse is to make and buy, worked out from a snapshot of what bears on it. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as Unit from "../../src/catalogue/Unit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as ReplenishmentRule from "../../src/inventory/ReplenishmentRule.ts";
import * as BillOfMaterials from "../../src/manufacturing/BillOfMaterials.ts";
import type * as Netting from "../../src/manufacturing/internal/netting.ts";
import * as Forecast from "../../src/manufacturing/Forecast.ts";
import * as LotSize from "../../src/manufacturing/LotSize.ts";
import * as Planned from "../../src/manufacturing/internal/planning.ts";
import * as Routing from "../../src/manufacturing/Routing.ts";
import * as WorkCentre from "../../src/manufacturing/WorkCentre.ts";
import * as WorkOrder from "../../src/manufacturing/WorkOrder.ts";
import { day, decimal, percent, quantity, unit } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (kind: number, last: number) =>
  `0190a6e4-1c2d-7abc-8def-${`${kind}`.padStart(2, "0")}${`${last}`.padStart(10, "0")}`;

/**
 * A bike takes a frame and two wheels, and a trailer two wheels. A wheel takes
 * a rim, 32 spokes and, in a phantom kit, a tyre. A frame is welded of pipe, and
 * what is left is bought.
 */
const names = [
  "bike",
  "trailer",
  "frame",
  "wheel",
  "kit",
  "pipe",
  "rim",
  "spoke",
  "tyre",
  "paint",
  "gift",
] as const;

type Name = (typeof names)[number];

const variantOf = (name: Name) => Product.VariantId.make(idOf(1, names.indexOf(name)));

const nameOf = (id: Product.VariantId) =>
  Option.getOrElse(
    Array.findFirst(names, (name): boolean => variantOf(name) === id),
    () => "something else",
  );

/** A Monday. */
const today = day("2026-07-06");

interface Part {
  readonly of: Name;
  readonly take: string;
  readonly unit?: string;
  readonly at?: string;
}

interface Recipe extends Partial<Omit<BillOfMaterials.BillOfMaterials, "components">> {
  readonly name: Name;
  readonly from: ReadonlyArray<Part>;
}

const standard: ReadonlyArray<Recipe> = [
  {
    name: "bike",
    from: [
      { of: "frame", take: "1", at: "FIT" },
      { of: "wheel", take: "2", at: "FINISH" },
      { of: "paint", take: "0.25", unit: "LTR", at: "FIT" },
    ],
  },
  { name: "trailer", from: [{ of: "wheel", take: "2" }] },
  { name: "frame", from: [{ of: "pipe", take: "3.5", unit: "MTR" }] },
  {
    name: "wheel",
    from: [
      { of: "rim", take: "1" },
      { of: "spoke", take: "32" },
      { of: "kit", take: "1" },
    ],
  },
  { name: "kit", isPhantom: true, from: [{ of: "tyre", take: "1" }] },
];

/** Days of one work centre that each of some operations takes, however much is made. */
const work: Partial<Record<Name, ReadonlyArray<readonly [code: string, days: number]>>> = {
  bike: [
    ["FIT", 2],
    ["FINISH", 1],
  ],
  frame: [["WELD", 2]],
  wheel: [["LACE", 1]],
};

const leadTimes: Partial<Record<Name, number>> = { pipe: 7, rim: 10, spoke: 3, tyre: 5 };

interface World {
  readonly onHand?: Partial<Record<Name, string>>;
  readonly needs?: ReadonlyArray<readonly [name: Name, amount: string, on?: string]>;
  readonly supplies?: ReadonlyArray<
    readonly [name: Name, amount: string, on: string, document: string, line?: string]
  >;
  readonly orders?: ReadonlyArray<
    Partial<WorkOrder.WorkOrder> & { readonly name: Name; readonly makes: string }
  >;
  readonly rules?: ReadonlyArray<
    Partial<ReplenishmentRule.ReplenishmentRule> & { readonly name: Name }
  >;
  readonly bills?: ReadonlyArray<Recipe>;
  readonly forecasts?: ReadonlyArray<
    readonly [name: Name, amount: string, from: string, until: string]
  >;
  /** What customers ordered, which is among the needs while it has not left. */
  readonly sold?: ReadonlyArray<readonly [name: Name, amount: string, on: string]>;
  readonly lots?: Partial<Record<Name, LotSize.Policy>>;
  /** What has a bill and is made no longer. */
  readonly retired?: ReadonlyArray<Name>;
  /** What was configured for a customer. */
  readonly configured?: ReadonlyArray<Name>;
  /** Whether what is needed is on sales orders. */
  readonly isSold?: boolean;
}

const billsOf = Effect.fnUntraced(function* (recipes: ReadonlyArray<Recipe>) {
  const bill = fieldsOf(yield* sampleOf(BillOfMaterials.BillOfMaterials));

  return Array.map(
    recipes,
    ({ name, from, ...changes }, index) =>
      new BillOfMaterials.BillOfMaterials({
        ...bill,
        id: BillOfMaterials.BillOfMaterialsId.make(idOf(2, index)),
        variantId: variantOf(name),
        quantity: quantity("1"),
        status: "active",
        validFrom: Option.some(day("2026-01-01")),
        validUntil: Option.none(),
        isPhantom: false,
        byProducts: [],
        ...changes,
        components: Array.map(from, ({ of, take, unit: code = "EA", at }, place) => ({
          id: BillOfMaterials.ComponentId.make(idOf(10 + index, place)),
          variantId: variantOf(of),
          quantity: quantity(take, code),
          scrap: percent("0"),
          isOptional: false,
          alternates: [],
          operation: Option.fromUndefinedOr(at),
        })),
      }),
  );
});

const snapshotOf = Effect.fnUntraced(function* ({
  onHand = {},
  needs = [],
  supplies = [],
  orders = [],
  rules = [],
  bills = standard,
  forecasts = [],
  sold = [],
  lots = {},
  retired = [],
  configured = [],
  isSold = true,
}: World) {
  const product = fieldsOf(yield* sampleOf(Product.Product));
  const routing = fieldsOf(yield* sampleOf(Routing.Routing));
  const order = fieldsOf(yield* sampleOf(WorkOrder.WorkOrder));
  const rule = fieldsOf(yield* sampleOf(ReplenishmentRule.ReplenishmentRule));
  const forecast = fieldsOf(yield* sampleOf(Forecast.Forecast));
  const lotSize = fieldsOf(yield* sampleOf(LotSize.LotSize));
  const centre = new WorkCentre.WorkCentre({
    ...fieldsOf(yield* sampleOf(WorkCentre.WorkCentre)),
    hoursPerDay: decimal("1"),
    efficiency: percent("100"),
    subdivision: Option.none(),
  });
  const made = yield* billsOf(bills);
  const snapshot: Planned.Snapshot = {
    today,
    products: HashMap.fromIterable(
      Array.map(names, (name, index) => [
        variantOf(name),
        new Product.Product({
          ...product,
          id: Product.ProductId.make(idOf(3, index)),
          audit: new Audit.AuditFields({ ...fieldsOf(product.audit), archivedAt: Option.none() }),
          kind: name === "paint" ? "consumable" : "stocked",
          baseUnit: unit(name === "pipe" ? "MTR" : name === "paint" ? "LTR" : "EA"),
          packs: [],
          variants: Array.map(
            product.variants,
            (variant) =>
              new Product.Variant({
                ...fieldsOf(variant),
                id: variantOf(name),
                configuration: Option.liftPredicate("Red", () => configured.includes(name)),
              }),
          ),
          isManufacturable:
            !Array.contains(retired, name) &&
            Array.some(made, ({ variantId }) => variantId === variantOf(name)),
          isPurchasable: name in leadTimes || name === "paint",
        }),
      ]),
    ),
    units: Unit.unitsOf([]),
    onHand: HashMap.fromIterable(
      Array.map(names, (name) => [variantOf(name), decimal(onHand[name] ?? "0")]),
    ),
    needs: Array.map(needs, ([name, amount, on]) => ({
      variantId: variantOf(name),
      quantity: decimal(amount),
      on: Option.map(Option.fromUndefinedOr(on), day),
      isSold,
    })),
    forecasts: Array.map(
      forecasts,
      ([name, amount, from, until], index) =>
        new Forecast.Forecast({
          ...forecast,
          id: Forecast.ForecastId.make(idOf(6, index)),
          variantId: variantOf(name),
          quantity: quantity(amount),
          from: day(from),
          until: day(until),
        }),
    ),
    sold: Array.map(sold, ([name, amount, on]) => ({
      variantId: variantOf(name),
      quantity: decimal(amount),
      on: day(on),
    })),
    lotSizes: Array.flatMap(names, (name) =>
      Array.map(
        Option.toArray(Option.fromUndefinedOr(lots[name])),
        (policy) => new LotSize.LotSize({ ...lotSize, variantId: variantOf(name), policy }),
      ),
    ),
    supplies: Array.map(
      supplies,
      ([name, amount, on, documentId, lineId = documentId]): Netting.Supply => ({
        variantId: variantOf(name),
        quantity: decimal(amount),
        // Nobody said when.
        expectedOn: Option.map(Option.liftPredicate(on, String.isNonEmpty), day),
        source: {
          kind: documentId.startsWith("PO") ? "purchase-order" : "work-order",
          documentId,
          lineId,
        },
      }),
    ),
    orders: Array.map(
      orders,
      ({ name, makes, ...changes }, index) =>
        new WorkOrder.WorkOrder({
          ...order,
          id: WorkOrder.WorkOrderId.make(idOf(4, index)),
          variantId: variantOf(name),
          quantity: quantity(makes),
          status: "planned",
          billOfMaterialsId: Option.none(),
          routingId: Option.none(),
          choices: [],
          plan: Option.none(),
          ...changes,
        }),
    ),
    rules: Array.map(
      rules,
      ({ name, ...changes }) =>
        new ReplenishmentRule.ReplenishmentRule({
          ...rule,
          variantId: variantOf(name),
          safetyStock: decimal("0"),
          seasons: [],
          route: "buy",
          ...changes,
        }),
    ),
    bills: made,
    routings: Array.flatMap(names, (name, index) =>
      Array.map(
        Option.toArray(Option.fromUndefinedOr(work[name])),
        (operations) =>
          new Routing.Routing({
            ...routing,
            id: Routing.RoutingId.make(idOf(5, index)),
            variantId: variantOf(name),
            quantity: quantity("1"),
            status: "active",
            validFrom: Option.some(day("2026-01-01")),
            validUntil: Option.none(),
            operations: Array.map(operations, ([code, days]) => ({
              code,
              workCentreId: centre.id,
              setupMinutes: decimal(`${days * 60}`),
              runMinutes: decimal("0"),
              queueMinutes: decimal("0"),
              moveMinutes: decimal("0"),
              instructions: Option.none(),
            })),
          }),
      ),
    ),
    centres: HashMap.make([centre.id, centre]),
    leadTimes: HashMap.fromIterable(
      Array.flatMap(names, (name) =>
        Array.map(
          Option.toArray(Option.fromUndefinedOr(leadTimes[name])),
          (days) => [variantOf(name), days] as const,
        ),
      ),
    ),
  };

  return snapshot;
});

/** A line as a planner would read it. */
const read = (line: Planned.Line) => {
  const onDay = (word: string, on: Option.Option<string>) =>
    Option.match(on, { onNone: () => "", onSome: (each) => ` ${word} ${each.slice(5)}` });
  return String.trim(
    [
      line.actBy.slice(5),
      ` ${line.kind} ${BigDecimal.format(line.quantity.amount)} ${nameOf(line.variantId)}`,
      onDay("due", line.dueOn),
      onDay("for", line.neededOn),
      line.isLate ? " LATE" : "",
      Option.match(line.supply, { onNone: () => "", onSome: (each) => ` (${each.documentId})` }),
      Option.match(line.reason, { onNone: () => "", onSome: (code) => `: ${code}` }),
    ].join(""),
  );
};

/** Saturdays and Sundays are not worked. */
const weekdays = (on: CalendarDate.CalendarDate) =>
  Effect.succeed(![0, 6].includes(CalendarDate.weekday(on)));

const planned = (world: World) =>
  Effect.map(
    Effect.flatMap(snapshotOf(world), (snapshot) => Planned.plan(snapshot, weekdays)),
    Array.map(read),
  );

const minMax = (min: string, max: string) =>
  Schema.decodeSync(ReplenishmentRule.Policy)({ _tag: "MinMax", min, max });

/** Wants the plan of each world. */
const cases = (worlds: Readonly<Record<string, readonly [World, ReadonlyArray<string>]>>) => {
  it.effect.each(Record.toEntries(worlds))("%s", ([, [world, lines]]) =>
    Effect.gen(function* () {
      expect(yield* planned(world)).toEqual(lines);
    }),
  );
};

const competing: World = {
  onHand: { bike: "1", wheel: "5", rim: "4", spoke: "100" },
  needs: [
    ["bike", "3", "2026-07-31"],
    ["trailer", "2", "2026-07-24"],
    ["bike", "2", "2026-08-07"],
    ["wheel", "1", "2026-07-20"],
  ],
};

describe("the plan of a product of several levels", () => {
  cases({
    "offsets each level by the time that it takes, for orders that compete for it": [
      competing,
      [
        "07-21 buy 7 pipe due 07-28 for 07-28",
        "07-24 make 2 trailer due 07-24 for 07-24",
        "07-26 buy 4 tyre due 07-31 for 07-31",
        "07-28 make 2 frame due 07-29 for 07-29",
        "07-28 buy 7 pipe due 08-04 for 08-04",
        "07-28 buy 4 rim due 08-07 for 08-07",
        "07-28 buy 28 spoke due 07-31 for 07-31",
        "07-29 make 2 bike due 07-31 for 07-31",
        "07-31 make 4 wheel due 07-31 for 07-31",
        "08-02 buy 4 tyre due 08-07 for 08-07",
        "08-04 make 2 frame due 08-05 for 08-05",
        "08-04 buy 128 spoke due 08-07 for 08-07",
        "08-05 make 2 bike due 08-07 for 08-07",
        "08-07 make 4 wheel due 08-07 for 08-07",
      ],
    ],
    "starts today what is too late to start, and says so": [
      { needs: [["bike", "1", "2026-07-08"]] },
      [
        "07-06 make 1 bike due 07-08 for 07-08",
        "07-06 make 1 frame due 07-07 for 07-06 LATE",
        "07-06 buy 3.5 pipe due 07-13 for 07-06 LATE",
        "07-06 buy 2 rim due 07-16 for 07-08 LATE",
        "07-06 buy 64 spoke due 07-09 for 07-08 LATE",
        "07-06 buy 2 tyre due 07-11 for 07-08 LATE",
        "07-08 make 2 wheel due 07-08 for 07-08",
      ],
    ],
    "takes what is overdue, or wanted at once, as needed today": [
      {
        needs: [
          ["rim", "1", "2026-06-01"],
          ["rim", "2"],
        ],
        onHand: { rim: "1" },
      },
      ["07-06 buy 2 rim due 07-16 for 07-06 LATE"],
    ],
    "goes by the bill that is in effect on the day that it is started": [
      {
        needs: [
          ["frame", "1", "2026-07-15"],
          ["frame", "1", "2026-08-14"],
        ],
        bills: [
          ...Array.map(standard, (bill) =>
            bill.name === "frame" ? { ...bill, validUntil: Option.some(day("2026-07-31")) } : bill,
          ),
          {
            name: "frame",
            validFrom: Option.some(day("2026-08-01")),
            from: [{ of: "pipe", take: "3", unit: "MTR" }],
          },
        ],
      },
      [
        "07-07 buy 3.5 pipe due 07-14 for 07-14",
        "07-14 make 1 frame due 07-15 for 07-15",
        "08-06 buy 3 pipe due 08-13 for 08-13",
        "08-13 make 1 frame due 08-14 for 08-14",
      ],
    ],
  });
});

describe("what is thought to be sold", () => {
  cases({
    "is needed as the period begins, or today, but for what was ordered of it": [
      {
        forecasts: [
          ["rim", "10", "2026-07-01", "2026-07-31"],
          ["rim", "8", "2026-08-01", "2026-08-31"],
        ],
        needs: [["rim", "3", "2026-07-20"]],
        sold: [
          ["rim", "3", "2026-07-20"],
          // It has left already.
          ["rim", "4", "2026-07-02"],
        ],
      },
      [
        "07-06 buy 3 rim due 07-16 for 07-06 LATE",
        "07-10 buy 3 rim due 07-20 for 07-20",
        "07-22 buy 8 rim due 08-01 for 08-01",
      ],
    ],
    "is nothing once the period is over, or when more was ordered": [
      {
        forecasts: [
          ["rim", "10", "2026-06-01", "2026-07-05"],
          ["rim", "2", "2026-07-20", "2026-07-26"],
        ],
        sold: [["rim", "5", "2026-07-20"]],
      },
      [],
    ],
    "adds up where periods overlap, and an order counts once, where the period ends first": [
      {
        forecasts: [
          ["rim", "10", "2026-07-20", "2026-08-31"],
          ["rim", "4", "2026-07-27", "2026-08-02"],
        ],
        sold: [
          ["rim", "6", "2026-07-28"],
          ["rim", "1", "2026-09-01"],
        ],
      },
      // Four of the six are off the second, and two off the first.
      ["07-10 buy 8 rim due 07-20 for 07-20"],
    ],
    "takes its components with it, beside those of what is ordered": [
      {
        forecasts: [["trailer", "5", "2026-07-20", "2026-07-26"]],
        needs: [
          ["trailer", "2", "2026-07-22"],
          ["wheel", "1", "2026-07-20"],
        ],
        sold: [["trailer", "2", "2026-07-22"]],
        onHand: { wheel: "9", rim: "9", spoke: "999", tyre: "9" },
      },
      [
        "07-20 make 3 trailer due 07-20 for 07-20",
        "07-22 make 2 trailer due 07-22 for 07-22",
        "07-22 make 2 wheel due 07-22 for 07-22",
      ],
    ],
  });
});

describe("the size of a lot", () => {
  const fixed = (amount: string) => LotSize.Fixed.make({ quantity: decimal(amount) });
  const atLeast = (minimum: string, multiple?: string) =>
    LotSize.MinMultiple.make({
      minimum: decimal(minimum),
      ...(multiple !== undefined && { multiple: decimal(multiple) }),
    });
  const twice: World = {
    needs: [
      ["rim", "25", "2026-07-20"],
      ["rim", "10", "2026-07-27"],
    ],
  };

  cases({
    "makes as many lots as it takes, and leaves the rest for what comes after": [
      { ...twice, lots: { rim: fixed("10") } },
      [
        "07-10 buy 10 rim due 07-20 for 07-20",
        "07-10 buy 10 rim due 07-20 for 07-20",
        "07-10 buy 10 rim due 07-20 for 07-20",
        "07-17 buy 10 rim due 07-27 for 07-27",
      ],
    ],
    "is at least so much, whatever is needed": [
      { ...twice, lots: { rim: atLeast("40") } },
      ["07-10 buy 40 rim due 07-20 for 07-20"],
    ],
    "is a multiple, also of more than the least": [
      { ...twice, lots: { rim: atLeast("20", "12") } },
      ["07-10 buy 36 rim due 07-20 for 07-20"],
    ],
    "counts for the components too, each of which has its own": [
      {
        needs: [["frame", "3", "2026-07-15"]],
        lots: { frame: fixed("2"), pipe: atLeast("0", "6") },
      },
      [
        "07-07 buy 18 pipe due 07-14 for 07-14",
        "07-14 make 2 frame due 07-15 for 07-15",
        "07-14 make 2 frame due 07-15 for 07-15",
      ],
    ],
    "is no reason to make a great many of them": [
      { needs: [["rim", "101", "2026-07-20"]], lots: { rim: fixed("1") } },
      ["07-20 unplanned 101 rim for 07-20: manufacturing.too-many-lots"],
    ],
  });
});

describe("what is already ordered", () => {
  cases({
    "is left alone when it comes on the day": [
      {
        needs: [["rim", "5", "2026-07-20"]],
        supplies: [["rim", "5", "2026-07-20", "PO-1"]],
      },
      [],
    ],
    "is hurried, put off or cancelled, the soonest used first": [
      {
        needs: [
          ["rim", "5", "2026-07-20"],
          ["rim", "5", "2026-08-03"],
        ],
        supplies: [
          ["rim", "5", "2026-07-27", "PO-1"],
          ["rim", "2", "2026-07-28", "PO-2"],
          ["rim", "3", "2026-08-03", "PO-3"],
          ["rim", "9", "2026-08-10", "PO-4"],
          ["rim", "9", "", "PO-5"],
        ],
      },
      [
        "07-06 cancel 9 rim (PO-5)",
        "07-20 expedite 5 rim due 07-27 for 07-20 (PO-1)",
        "07-28 defer 2 rim due 07-28 for 08-03 (PO-2)",
        "08-10 cancel 9 rim due 08-10 (PO-4)",
      ],
    ],
    "counts what is overdue as coming today": [
      {
        needs: [["rim", "5", "2026-07-06"]],
        supplies: [["rim", "5", "2026-06-22", "PO-1"]],
      },
      [],
    ],
    "counts what is left over from making something else, and never says to change it": [
      {
        needs: [["rim", "1", "2026-07-20"]],
        supplies: [
          ["rim", "1", "2026-07-27", "WO-1", "left-over"],
          ["rim", "1", "2026-07-27", "WO-2", "left-over"],
        ],
      },
      [],
    ],
    "covers a part of what is needed": [
      {
        needs: [["spoke", "50", "2026-07-20"]],
        supplies: [["spoke", "20", "2026-07-20", "PO-1"]],
      },
      ["07-17 buy 30 spoke due 07-20 for 07-20"],
    ],
  });
});

describe("planned orders", () => {
  cases({
    "bring what they make, and take their components": [
      {
        needs: [["trailer", "2", "2026-07-24"]],
        orders: [
          { name: "wheel", makes: "4", startsOn: day("2026-07-22"), dueOn: day("2026-07-23") },
        ],
      },
      [
        "07-12 buy 4 rim due 07-22 for 07-22",
        "07-17 buy 4 tyre due 07-22 for 07-22",
        "07-19 buy 128 spoke due 07-22 for 07-22",
        "07-23 defer 4 wheel due 07-23 for 07-24 (0190a6e4-1c2d-7abc-8def-040000000000)",
        "07-24 make 2 trailer due 07-24 for 07-24",
      ],
    ],
    "are listed when they can't be made, and the rest is planned": [
      {
        orders: [
          { name: "kit", makes: "1", startsOn: day("2026-07-22"), dueOn: day("2026-07-22") },
        ],
        needs: [["spoke", "1", "2026-07-22"]],
      },
      [
        "07-19 buy 1 spoke due 07-22 for 07-22",
        "07-22 unplanned 1 kit for 07-22 (0190a6e4-1c2d-7abc-8def-040000000000): manufacturing.phantom",
        "07-22 cancel 1 kit due 07-22 (0190a6e4-1c2d-7abc-8def-040000000000)",
      ],
    ],
  });
});

describe("what was configured for a customer", () => {
  const sold: World = { needs: [["trailer", "2", "2026-07-24"]], onHand: { wheel: "9" } };
  cases({
    "is left to the order that it was sold on": [{ ...sold, configured: ["trailer"] }, []],
    "is planned where something else is made from it": [
      { needs: [["trailer", "1", "2026-07-24"]], configured: ["wheel"] },
      [
        "07-14 buy 2 rim due 07-24 for 07-24",
        "07-19 buy 2 tyre due 07-24 for 07-24",
        "07-21 buy 64 spoke due 07-24 for 07-24",
        "07-24 make 1 trailer due 07-24 for 07-24",
        "07-24 make 2 wheel due 07-24 for 07-24",
      ],
    ],
    "is planned where it is taken by other than a sales order": [
      { ...sold, configured: ["trailer"], isSold: false },
      ["07-24 make 2 trailer due 07-24 for 07-24"],
    ],
    "is planned where some is thought to be sold": [
      {
        onHand: { wheel: "9" },
        configured: ["trailer"],
        forecasts: [["trailer", "3", "2026-07-20", "2026-07-26"]],
      },
      ["07-20 make 3 trailer due 07-20 for 07-20"],
    ],
    "is planned where a rule keeps some of it": [
      {
        ...sold,
        configured: ["trailer"],
        rules: [{ name: "trailer", policy: minMax("0", "1"), route: "make" }],
      },
      ["07-24 make 3 trailer due 07-24 for 07-24"],
    ],
    "still has what its own work orders take planned": [
      {
        ...sold,
        onHand: {},
        configured: ["trailer"],
        bills: [{ name: "trailer", from: [{ of: "tyre", take: "2" }] }],
        orders: [
          { name: "trailer", makes: "2", startsOn: day("2026-07-24"), dueOn: day("2026-07-24") },
        ],
      },
      ["07-19 buy 4 tyre due 07-24 for 07-24"],
    ],
  });
});

describe("replenishment rules", () => {
  cases({
    "keep enough whatever is promised, and get it as they say": [
      {
        onHand: { spoke: "120", frame: "1" },
        needs: [["spoke", "50", "2026-07-20"]],
        rules: [
          { name: "spoke", policy: minMax("80", "200"), safetyStock: decimal("20") },
          { name: "frame", policy: minMax("2", "4"), route: "make" },
        ],
      },
      [
        "07-06 make 3 frame due 07-07 for 07-06 LATE",
        "07-06 buy 10.5 pipe due 07-13 for 07-06 LATE",
        "07-17 buy 150 spoke due 07-20 for 07-20",
      ],
    ],
    "turn with the seasons, up to the last day that something is needed": [
      {
        onHand: { spoke: "100" },
        needs: [["spoke", "1", "2026-08-20"]],
        rules: [
          {
            name: "spoke",
            policy: minMax("10", "10"),
            seasons: [
              {
                from: "08-10",
                to: "09-30",
                policy: minMax("300", "400"),
                safetyStock: decimal("0"),
              },
            ],
          },
        ],
      },
      ["08-07 buy 300 spoke due 08-10 for 08-10"],
    ],
  });
});

describe("what can't be planned", () => {
  cases({
    "is a line with the reason, and stops nothing else": [
      {
        needs: [
          ["gift", "1", "2026-07-20"],
          ["kit", "1", "2026-07-20"],
          ["frame", "1", "2026-07-20"],
          ["rim", "1", "2026-07-20"],
        ],
        bills: Array.map(standard, (bill) =>
          bill.name === "frame" ? { ...bill, validFrom: Option.some(day("2026-09-01")) } : bill,
        ),
      },
      [
        "07-10 buy 1 rim due 07-20 for 07-20",
        "07-20 unplanned 1 gift for 07-20: manufacturing.no-source",
        "07-20 unplanned 1 frame for 07-20: manufacturing.no-bill",
        "07-20 unplanned 1 kit for 07-20: manufacturing.phantom",
      ],
    ],
    "plans no work order that would be refused": [
      {
        retired: ["frame"],
        rules: [{ name: "frame", route: "make", policy: minMax("0", "1") }],
        needs: [["frame", "1", "2026-07-20"]],
      },
      ["07-20 unplanned 2 frame for 07-20: manufacturing.not-manufacturable"],
    ],
  });
});

describe("the whole plan", () => {
  it.effect("is refused when something would be part of itself", () =>
    Effect.gen(function* () {
      const bills: ReadonlyArray<Recipe> = [
        ...standard,
        { name: "pipe", from: [{ of: "bike", take: "1" }] },
      ];
      const refusal = yield* Effect.flip(planned({ bills }));
      expect(refusal).toMatchObject({ code: "manufacturing.cycle" });
    }),
  );
});
