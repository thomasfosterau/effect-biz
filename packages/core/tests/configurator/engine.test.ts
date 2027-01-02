/** Unit: what choices come to, and what keeps them from being made. */
import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Product from "../../src/catalogue/Product.ts";
import type * as Choice from "../../src/configurator/Choice.ts";
import * as ConfigurableProduct from "../../src/configurator/ConfigurableProduct.ts";
import * as Formula from "../../src/configurator/Formula.ts";
import { Engine } from "../../src/configurator/ProviderInternal.ts";
import * as WorkCentre from "../../src/manufacturing/WorkCentre.ts";
import { decimal, show, unit } from "../catalogue/fixtures.ts";
import { desk } from "./fixtures.ts";

const variant = (digit: string) =>
  Product.VariantId.make(`0190a6e4-1c2d-7abc-8def-00000000000${digit}`);
const [oak, glass, leg, drawer] = [variant("1"), variant("2"), variant("3"), variant("4")];
const model = desk({
  oak,
  glass,
  leg,
  drawer,
  centre: WorkCentre.WorkCentreId.make("0190a6e4-1c2d-7abc-8def-000000000005"),
});
const names = HashMap.fromIterable([
  [oak, "oak"],
  [glass, "glass"],
  [leg, "leg"],
  [drawer, "drawer"],
]);

const pick = (group: string, ...options: ReadonlyArray<string>): Choice.Choice => ({
  group,
  options,
});
const size = (group: string, value: string): Choice.Choice => ({ group, value: decimal(value) });

/** Each problem as `"group option: reason"`. */
const problemsOf = Array.map(
  ({ group, option, reason }: Choice.Problem) =>
    `${[...Option.toArray(group), ...Option.toArray(option)].join(" ")}: ${reason}`,
);
const problemsWith = (...choices: Choice.Choices) =>
  problemsOf(Engine.resolve(model, choices).problems);

const recipeWith = (...choices: Choice.Choices) => {
  const recipe = Engine.recipeOf(model, Engine.resolve(model, choices));
  return Result.map(recipe, ({ components, operations, additions }) => ({
    components: Array.map(
      components,
      ({ variantId, quantity }) =>
        `${show(quantity)} ${Option.getOrElse(HashMap.get(names, variantId), () => "?")}`,
    ),
    operations: Array.map(operations, ({ code, setupMinutes, runMinutes }) =>
      [
        code,
        ...Array.map([setupMinutes, runMinutes], (minutes) =>
          minutes === undefined ? "none" : BigDecimal.format(minutes),
        ),
      ].join(" "),
    ),
    additions: Array.map(
      additions,
      ({ text, amounts }) => `${text}: ${Array.map(amounts, show).join(", ")}`,
    ),
  }));
};

describe("what may be chosen", () => {
  it("takes the defaults of what nobody chose", () => {
    const { description, problems, choices } = Engine.resolve(model, []);
    expect(problems).toEqual([]);
    expect(description).toBe("Width 1200 mm, Depth 600 mm, Top Oak, Legs Wood");
    expect(choices).toContainEqual({ group: "extras", options: [] });
  });

  it("says why of each choice that the rules refuse, all at once", () => {
    expect(problemsWith(pick("top", "glass"), pick("extras", "drawer"), size("width", "2000")))
      .toMatchInlineSnapshot(`
        [
          "legs: A glass top needs steel legs",
          "extras drawer: A drawer can't hang from glass",
          "width: Glass comes no wider than 1800 mm",
          "depth: A wide desk must be a deep one",
        ]
      `);
    expect(
      problemsWith(pick("top", "glass"), pick("legs", "steel"), size("width", "1800")),
    ).toEqual([]);
  });

  it("has a limit follow another number", () => {
    expect(problemsWith(size("width", "2100"), size("depth", "750"))).toHaveLength(1);
    expect(problemsWith(size("width", "2100"), size("depth", "800"))).toEqual([]);
  });

  it("refuses what the product does not have, or not that way", () => {
    expect(
      problemsWith(
        size("width", "1250"),
        size("depth", "500"),
        pick("top", "oak", "glass", "brass"),
        pick("legs"),
        size("extras", "1"),
        pick("colour", "red"),
      ),
    ).toMatchInlineSnapshot(`
      [
        "colour: There is no colour to choose",
        "width: Width goes up from 900 mm by 100 mm",
        "depth: Depth is from 600 mm to 900 mm",
        "top brass: Top has no option brass",
        "top glass: Only one option of Top may be chosen",
        "legs: Choose an option of Legs",
        "extras: Extras has options",
        "legs: A glass top needs steel legs",
      ]
    `);
  });

  it("says what else may be chosen now", () => {
    const { unavailable, ranges } = Engine.resolve(model, [
      pick("top", "glass"),
      pick("legs", "steel"),
    ]);
    expect(Array.map(unavailable, ({ group, option }) => `${group} ${option}`)).toEqual([
      "legs wood",
      "extras drawer",
    ]);
    expect(
      Array.map(
        ranges,
        ({ group, minimum, maximum }) =>
          `${group} ${BigDecimal.format(minimum)}-${BigDecimal.format(maximum)}`,
      ),
    ).toEqual(["width 900-1800", "depth 600-900"]);
  });
});

describe("what choices come to", () => {
  it("works out materials, work and prices from the numbers", () => {
    expect(recipeWith(size("depth", "750"), pick("extras", "drawer"))).toMatchInlineSnapshot(`
      {
        "_id": "Result",
        "_tag": "Success",
        "success": {
          "additions": [
            "Extras Drawer: 120.5 AUD",
          ],
          "components": [
            "4 EA leg",
            "0.9 MTK oak",
            "1 EA drawer",
          ],
          "operations": [
            "CUT 0 9",
            "ASSEMBLE 5 40",
          ],
        },
      }
    `);
    expect(recipeWith(size("width", "1800"), pick("top", "glass"), pick("legs", "steel")))
      .toMatchInlineSnapshot(`
        {
          "_id": "Result",
          "_tag": "Success",
          "success": {
            "additions": [
              "Top Glass: 216 AUD",
              "Legs Steel: 80 AUD",
            ],
            "components": [
              "6 EA leg",
              "1.08 MTK glass",
            ],
            "operations": [
              "CUT 0 10.8",
              "POLISH 0 30",
              "ASSEMBLE 5 20",
            ],
          },
        }
      `);
  });

  it("refuses less than nothing of a component", () => {
    const less = {
      ...model,
      effects: {
        components: [
          {
            variantId: leg,
            unit: unit("EA"),
            quantity: {
              _tag: "Difference",
              from: { _tag: "Value", value: decimal("1000") },
              less: { _tag: "Input", group: "width" },
            } satisfies Formula.Formula,
          },
        ],
      },
    };
    const recipe = Engine.recipeOf(less, Engine.resolve(less, []));
    expect(Result.match(recipe, { onSuccess: () => [], onFailure: problemsOf })).toEqual([
      ": Configured would use less than nothing of a component",
    ]);
  });
});

describe("telling configurations apart", () => {
  const keyOf = (from: typeof model, ...choices: Choice.Choices) =>
    Engine.keyOf("desk", Engine.resolve(from, choices));

  it("gives one key for the same choices, however they are written", () => {
    const key = keyOf(model, size("width", "1200"), pick("extras", "drawer", "cable"));
    expect(keyOf(model, pick("extras", "cable", "drawer"), size("width", "1200.0"))).toBe(key);
    expect(
      keyOf({ ...model, groups: Array.reverse(model.groups) }, pick("extras", "cable", "drawer")),
    ).toBe(key);
    expect(keyOf(model, pick("extras", "drawer"))).not.toBe(key);
  });

  it("is not changed by an option group that is added later", () => {
    const more: typeof model = {
      ...model,
      groups: [
        ...model.groups,
        { _tag: "Options", code: "lamp", name: "Lamp", options: [{ code: "led", name: "LED" }] },
      ],
    };
    expect(keyOf(more)).toBe(keyOf(model));
    expect(keyOf(more, pick("lamp", "led"))).not.toBe(keyOf(model));
  });
});

describe("a model", () => {
  const faultsOf = (changes: Partial<typeof model>) =>
    Result.match(ConfigurableProduct.check({ ...model, ...changes }), {
      onSuccess: () => [],
      onFailure: ({ issues }) =>
        Array.map(issues, ({ path, message }) => `${path.join(".")}: ${message}`),
    });

  it("is refused for everything it names and does not have", () => {
    expect(faultsOf({})).toEqual([]);
    expect(
      faultsOf({
        groups: [
          {
            _tag: "Number",
            code: "width",
            name: "Width",
            minimum: decimal("10"),
            maximum: decimal("5"),
          },
          {
            _tag: "Number",
            code: "width",
            name: "Width",
            minimum: decimal("0"),
            maximum: decimal("5"),
            step: decimal("2"),
            default: decimal("3"),
          },
          {
            _tag: "Options",
            code: "top",
            name: "Top",
            options: [
              { code: "oak", name: "Oak", isDefault: true },
              { code: "oak", name: "Oak", isDefault: true },
            ],
          },
        ],
        operations: [],
      }),
    ).toMatchInlineSnapshot(`
      [
        "groups.1.code: width is there twice",
        "groups.0.maximum: It is less than the minimum",
        "groups.1.default: It is out of range, or between two steps",
        "groups.2.options.1.code: oak is there twice",
        "groups.2.options: Only one option is chosen, so only one is the default",
        "effects.components.0.operation: There is no operation ASSEMBLE",
        "rules.0.when: There is no option glass in top",
        "rules.0.options.0: There is no option steel in legs",
        "rules.1.when: There is no option glass in top",
        "rules.1.options.0: There is no option drawer in extras",
        "rules.2.when: There is no option glass in top",
        "rules.3.group: There is no number depth",
      ]
    `);
  });
});

describe("a count", () => {
  it("rounds up and down the right way, below zero too", () => {
    const count = (value: string, round: "up" | "down") =>
      BigDecimal.format(
        Formula.evaluate(
          {
            _tag: "Count",
            of: { _tag: "Value", value: decimal(value) },
            per: decimal("0.5"),
            round,
          },
          decimal.bind(null, "0"),
        ),
      );
    expect(
      Array.map(["1.5", "1.6", "-1.6"], (each) => [count(each, "up"), count(each, "down")]),
    ).toEqual([
      ["3", "3"],
      ["4", "3"],
      ["-3", "-4"],
    ]);
  });
});
