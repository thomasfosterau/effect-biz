/** Unit: what making something takes and costs, down through the bills of what it is made from. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Product from "../../src/catalogue/Product.ts";
import * as Unit from "../../src/catalogue/Unit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as BillOfMaterials from "../../src/manufacturing/BillOfMaterials.ts";
import type * as Explosion from "../../src/manufacturing/Explosion.ts";
import * as Routing from "../../src/manufacturing/Routing.ts";
import * as WorkCentre from "../../src/manufacturing/WorkCentre.ts";
import * as Costing from "../../src/manufacturing/internal/costing.ts";
import * as Exploding from "../../src/manufacturing/internal/explosion.ts";
import type * as Recipes from "../../src/manufacturing/internal/recipes.ts";
import { AUD, day, decimal, money, percent, quantity, show, unit } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (kind: number, last: number) =>
  `0190a6e4-1c2d-7abc-8def-${String(kind).padStart(2, "0")}${String(last).padStart(10, "0")}`;

const names = ["table", "frame", "rail", "steel", "varnish", "offcut", "wood", "cover"] as const;

type Name = (typeof names)[number];

const variantOf = (name: Name) => Product.VariantId.make(idOf(1, names.indexOf(name)));

const nameOf = (id: Product.VariantId) =>
  Option.getOrElse(
    Array.findFirst(names, (name): boolean => variantOf(name) === id),
    () => "something else",
  );

/** The unit that each is counted in. */
const units: Partial<Record<Name, string>> = {
  steel: "MTR",
  wood: "MTR",
  varnish: "LTR",
  offcut: "KGM",
};

const on = day("2026-07-01");

interface Part extends Partial<Omit<BillOfMaterials.Component, "variantId" | "quantity">> {
  readonly of: Name;
  readonly take: readonly [amount: string, unit: string];
}

interface Recipe extends Partial<BillOfMaterials.BillOfMaterials> {
  readonly makes?: string;
  readonly from: ReadonlyArray<Part>;
}

/** The component of a bill at a place. */
const componentOf = (name: Name, index: number) =>
  BillOfMaterials.ComponentId.make(idOf(2 + names.indexOf(name), index));

/**
 * Ten tables take ten frames and varnish; a frame takes four rails; a hundred
 * rails take 150 feet of steel, which the catalogue counts in metres.
 */
const standard: Partial<Record<Name, Recipe>> = {
  table: {
    makes: "10",
    from: [
      { of: "frame", take: ["10", "EA"] },
      { of: "varnish", take: ["250", "MLT"], scrap: percent("4") },
      { of: "cover", take: ["10", "EA"], isOptional: true },
    ],
  },
  frame: { from: [{ of: "rail", take: ["4", "EA"], scrap: percent("10") }] },
  rail: {
    makes: "100",
    from: [
      {
        of: "steel",
        take: ["150", "FOT"],
        alternates: [{ variantId: variantOf("wood"), quantity: quantity("60", "MTR") }],
      },
    ],
    byProducts: [
      {
        variantId: variantOf("offcut"),
        quantity: quantity("500", "GRM"),
        costShare: percent("10"),
      },
    ],
  },
};

const recipesOf = Effect.fnUntraced(function* (bills: Partial<Record<Name, Recipe>>) {
  const bill = yield* sampleOf(BillOfMaterials.BillOfMaterials);
  const product = yield* sampleOf(Product.Product);
  const given = Array.flatMap(names, (name) =>
    Array.map(Option.toArray(Option.fromUndefinedOr(bills[name])), (recipe) => ({ name, recipe })),
  );
  const made = Array.map(given, ({ name, recipe: { makes = "1", from, ...changes } }) => {
    const variantId = variantOf(name);
    return [
      variantId,
      new BillOfMaterials.BillOfMaterials({
        ...fieldsOf(bill),
        id: BillOfMaterials.BillOfMaterialsId.make(idOf(20, names.indexOf(name))),
        variantId,
        quantity: quantity(makes),
        isPhantom: false,
        byProducts: [],
        ...changes,
        components: Array.map(from, ({ of, take: [amount, code], ...part }, index) => ({
          id: componentOf(name, index),
          scrap: percent("0"),
          isOptional: false,
          alternates: [],
          operation: Option.none(),
          ...part,
          variantId: variantOf(of),
          quantity: quantity(amount, code),
        })),
      }),
    ] as const;
  });
  const recipes: Recipes.Recipes = {
    bills: HashMap.fromIterable(made),
    products: HashMap.fromIterable(
      Array.map(names, (name) => [
        variantOf(name),
        new Product.Product({
          ...fieldsOf(product),
          baseUnit: unit(units[name] ?? "EA"),
          packs: [],
        }),
      ]),
    ),
    units: Unit.unitsOf([]),
  };
  const table = yield* Effect.orDie(
    Effect.fromOption(HashMap.get(recipes.bills, variantOf("table"))),
  );

  return { recipes, table };
});

const refusalOf = <A>(answer: Effect.Effect<A, Recipes.Refusal>) =>
  Effect.match(answer, {
    onSuccess: () => "Accepted",
    onFailure: (error) => ("code" in error ? error.code : error._tag),
  });

const exploding = (
  bills: Partial<Record<Name, Recipe>>,
  input: Partial<Pick<Explosion.ExplodeInput, "quantity" | "choices" | "depth">> = {},
) =>
  Effect.flatMap(recipesOf(bills), ({ recipes, table }) =>
    Effect.fromResult(Exploding.explode(recipes, table, { quantity: quantity("3"), ...input }, on)),
  );

/** Each line as its depth, what it is and how much of it. */
const linesOf = ({ lines }: Explosion.Explosion) =>
  Array.map(
    lines,
    ({ path, variantId, quantity: taken, isPhantom }) =>
      `${path.length} ${nameOf(variantId)} ${show(taken)}${isPhantom ? " (phantom)" : ""}`,
  );

const chosen = (name: Name, index: number, variant?: Name): Explosion.Choice => ({
  componentId: componentOf(name, index),
  ...(variant !== undefined && { variantId: variantOf(variant) }),
});

describe("what making something takes", () => {
  it.effect("goes down three levels, with scrap, in the units of each product", () =>
    Effect.gen(function* () {
      const result = yield* exploding(standard);
      // Three frames take 13.2 rails, so 14 are made, of 21 feet of steel.
      expect(linesOf(result)).toEqual([
        "1 frame 3 EA",
        "2 rail 14 EA",
        "3 steel 6.4008 MTR",
        "1 varnish 0.078 LTR",
      ]);
      const { lines, byProducts } = result;
      expect(Array.map(lines, ({ path }) => path)).toEqual([
        [componentOf("table", 0)],
        [componentOf("table", 0), componentOf("frame", 0)],
        [componentOf("table", 0), componentOf("frame", 0), componentOf("rail", 0)],
        [componentOf("table", 1)],
      ]);
      expect(
        Array.map(byProducts, (each) => `${nameOf(each.variantId)} ${show(each.quantity)}`),
      ).toEqual(["offcut 0.07 KGM"]);
    }),
  );

  const { rail } = standard;

  it.effect("counts no phantom, and goes through them when it goes down one level", () =>
    Effect.gen(function* () {
      const bills = { ...standard, ...(rail && { rail: { ...rail, isPhantom: true } }) };
      // 13.2 rails, and no more, take 19.8 feet of steel.
      expect(linesOf(yield* exploding(bills))).toContain("3 steel 6.03504 MTR");
      expect(linesOf(yield* exploding(bills, { depth: "one" }))).toEqual([
        "1 frame 3 EA",
        "1 varnish 0.078 LTR",
      ]);
      const phantomFrame = {
        ...standard,
        ...(standard.frame && { frame: { ...standard.frame, isPhantom: true } }),
      };
      expect(linesOf(yield* exploding(phantomFrame, { depth: "one" }))).toEqual([
        "1 frame 3 EA (phantom)",
        "2 rail 14 EA",
        "1 varnish 0.078 LTR",
      ]);
    }),
  );

  it.effect("uses optional components and alternates only when they are chosen", () =>
    Effect.gen(function* () {
      const choices = [chosen("table", 2), chosen("rail", 0, "wood")];
      expect(linesOf(yield* exploding(standard, { choices }))).toEqual([
        "1 frame 3 EA",
        "2 rail 14 EA",
        "3 wood 8.4 MTR",
        "1 varnish 0.078 LTR",
        "1 cover 3 EA",
      ]);
    }),
  );

  const twice = (of: Name): Recipe => ({
    from: Array.makeBy(50, () => ({ of, take: ["1", "EA"] as const })),
  });

  it.effect.each<readonly [string, Partial<Record<Name, Recipe>>, Explosion.Choices, string]>([
    [
      "a cycle, which two people made at once",
      { ...standard, rail: { from: [{ of: "frame", take: ["1", "EA"] }] } },
      [],
      "manufacturing.cycle",
    ],
    ["a choice of no component", standard, [chosen("cover", 0)], "manufacturing.choice"],
    [
      "a choice of something that is no alternate",
      standard,
      [chosen("rail", 0, "varnish")],
      "manufacturing.choice",
    ],
    [
      "more lines than can be worked out",
      { table: twice("frame"), frame: twice("rail"), rail: twice("cover") },
      [],
      "manufacturing.too-many-lines",
    ],
  ])("is refused for %s", ([, bills, choices, expected]) =>
    Effect.gen(function* () {
      expect(yield* refusalOf(exploding(bills, { choices }))).toBe(expected);
    }),
  );
});

describe("what making something costs", () => {
  const rolledUp = (
    bought: ReadonlyArray<readonly [Name, string]>,
    choices: Explosion.Choices = [],
    bills = standard,
    work: Pick<Parameters<typeof Costing.rollUp>[0], "routings" | "centres"> = {
      routings: HashMap.empty(),
      centres: HashMap.empty(),
    },
  ) =>
    Effect.flatMap(recipesOf(bills), ({ recipes, table }) =>
      Effect.fromResult(
        Costing.rollUp(
          {
            recipes,
            bought: HashMap.fromIterable(
              Array.map(bought, ([name, amount]) => [variantOf(name), money(amount)] as const),
            ),
            ...work,
            currency: AUD,
            choices,
            on,
          },
          table,
        ),
      ),
    );

  it.effect("adds up three levels, less what the by-products bear", () =>
    Effect.gen(function* () {
      const cost = yield* rolledUp([
        ["steel", "10"],
        ["varnish", "30"],
      ]);
      // A hundred rails take 45.72 m of steel, 457.20, of which the offcuts bear a tenth.
      expect(
        Array.map(cost.components, (each) => [
          nameOf(each.variantId),
          show(each.quantity),
          show(each.unitCost),
          show(each.cost),
        ]),
      ).toEqual([
        ["frame", "10 EA", "18.10512 AUD", "181.0512 AUD"],
        ["varnish", "0.26 LTR", "30 AUD", "7.8 AUD"],
      ]);
      expect([show(cost.cost), show(cost.unitCost)]).toEqual(["188.8512 AUD", "18.88512 AUD"]);
    }),
  );

  it.effect("adds the work at every level, each setup shared over a usual batch", () =>
    Effect.gen(function* () {
      const bench = new WorkCentre.WorkCentre({
        ...fieldsOf(yield* sampleOf(WorkCentre.WorkCentre)),
        efficiency: percent("75"),
        rates: { labour: money("45"), machine: money("12"), overhead: money("3") },
      });
      const sample = yield* sampleOf(Routing.Routing);
      const routed = (name: Name, batch: string, setup: string, run: string) => {
        const variantId = variantOf(name);
        const operation: Routing.Operation = {
          code: "MAKE",
          workCentreId: bench.id,
          setupMinutes: decimal(setup),
          runMinutes: decimal(run),
          queueMinutes: decimal("600"),
          moveMinutes: decimal("600"),
          instructions: Option.none(),
        };
        return [
          variantId,
          new Routing.Routing({
            ...fieldsOf(sample),
            variantId,
            quantity: quantity(batch),
            operations: [operation],
          }),
        ] as const;
      };
      const cost = yield* rolledUp(
        [
          ["steel", "10"],
          ["varnish", "30"],
        ],
        [],
        standard,
        {
          // Ten tables are two batches: 180 minutes, which take 240 there.
          routings: HashMap.make(
            routed("table", "5", "30", "60"),
            routed("rail", "100", "0", "60"),
          ),
          centres: HashMap.make([bench.id, bench]),
        },
      );
      expect(
        Array.map(cost.operations, ({ minutes, labour, machine, overhead }) => [
          BigDecimal.format(minutes),
          show(labour),
          show(machine),
          show(overhead),
        ]),
      ).toEqual([["240", "180 AUD", "48 AUD", "12 AUD"]]);
      // A hundred rails take 80 minutes, 80.00, of which the offcuts bear a tenth: 3.168 a frame.
      const [frame] = cost.components;
      expect(Option.map(Option.fromUndefinedOr(frame), (each) => show(each.unitCost))).toEqual(
        Option.some("21.27312 AUD"),
      );
      expect(show(cost.cost)).toBe("460.5312 AUD");
    }),
  );

  it.effect("is refused without a cost of what is used, and of that alone", () =>
    Effect.gen(function* () {
      const missing = yield* Effect.flip(rolledUp([]));
      expect(missing).toMatchObject({
        code: "manufacturing.no-cost",
        details: Option.some({
          variantIds: `${variantOf("steel")}, ${variantOf("varnish")}`,
        }),
      });
      const wooden = rolledUp(
        [
          ["wood", "1"],
          ["varnish", "30"],
        ],
        [chosen("rail", 0, "wood")],
      );
      expect(yield* refusalOf(wooden)).toBe("Accepted");
    }),
  );

  it.effect("is refused for a cycle", () =>
    Effect.gen(function* () {
      const bills: typeof standard = {
        ...standard,
        rail: { from: [{ of: "frame", take: ["1", "EA"] }] },
      };
      expect(yield* refusalOf(rolledUp([], [], bills))).toBe("manufacturing.cycle");
    }),
  );
});
