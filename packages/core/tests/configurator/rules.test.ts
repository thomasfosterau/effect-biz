/** Unit: when a rule's condition holds, and how large a condition or a formula may be. */
import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import * as Formula from "../../src/configurator/Formula.ts";
import * as Rule from "../../src/configurator/Rule.ts";
import { decimal } from "../catalogue/fixtures.ts";

const glass: Rule.Condition = { _tag: "Chosen", group: "top", option: "glass" };
const steel: Rule.Condition = { _tag: "Chosen", group: "legs", option: "steel" };
const wide: Rule.Condition = { _tag: "Between", group: "width", minimum: decimal("1500") };
const narrow: Rule.Condition = { _tag: "Between", group: "width", maximum: decimal("1500") };

/** A glass top on wooden legs, of some width. */
const holds = (condition: Rule.Condition, width = "1500") =>
  Rule.holds(condition, {
    isChosen: (group, option) => group === "top" && option === "glass",
    numberOf: () => decimal(width),
  });

describe("a condition", () => {
  it("has both ends of a range in it, and either may be left open", () => {
    expect([holds(wide), holds(narrow)]).toEqual([true, true]);
    expect([holds(wide, "1499.9"), holds(narrow, "1500.1")]).toEqual([false, false]);
  });

  it("is made of others, as deep as it goes", () => {
    expect(holds({ _tag: "Every", of: [glass, steel] })).toBe(false);
    expect(holds({ _tag: "Some", of: [glass, steel] })).toBe(true);
    expect(
      holds({
        _tag: "Every",
        of: [glass, { _tag: "Not", condition: { _tag: "Some", of: [steel, narrow] } }],
      }),
    ).toBe(false);
    expect(
      holds(
        {
          _tag: "Every",
          of: [glass, { _tag: "Not", condition: { _tag: "Some", of: [steel, narrow] } }],
        },
        "1800",
      ),
    ).toBe(true);
  });

  it("holds of nothing at all where every part must, and not where some must", () => {
    expect([holds({ _tag: "Every", of: [] }), holds({ _tag: "Some", of: [] })]).toEqual([
      true,
      false,
    ]);
  });

  it("asks about each choice in it, however deep", () => {
    expect(
      Rule.askedBy({
        _tag: "Some",
        of: [glass, { _tag: "Not", condition: { _tag: "Every", of: [steel, wide] } }],
      }),
    ).toEqual([glass, steel, wide]);
  });

  it("is refused when it has too many parts, which are counted inside each other too", () => {
    const isCondition = Schema.is(Rule.Condition);
    const nested = (count: number): Rule.Condition => ({
      _tag: "Not",
      condition: { _tag: "Every", of: Array.makeBy(count, () => glass) },
    });
    expect([
      isCondition(nested(Rule.maxParts - 2)),
      isCondition(nested(Rule.maxParts - 1)),
    ]).toEqual([true, false]);
  });
});

describe("a formula", () => {
  it("is refused when it has too many parts, which are counted inside each other too", () => {
    const isFormula = Schema.is(Formula.Formula);
    const value: Formula.Formula = { _tag: "Value", value: decimal("1") };
    const nested = (count: number): Formula.Formula => ({
      _tag: "Difference",
      from: { _tag: "Sum", of: Array.makeBy(count, () => value) },
      less: value,
    });
    expect([
      isFormula(nested(Formula.maxParts - 3)),
      isFormula(nested(Formula.maxParts - 2)),
    ]).toEqual([true, false]);
  });
});
