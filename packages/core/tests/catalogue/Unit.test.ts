import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Result from "effect/Result";
import * as Barcode from "../../src/catalogue/Barcode.ts";
import * as Unit from "../../src/catalogue/Unit.ts";
import { decimal, quantity, show, unit } from "./fixtures.ts";

const units = Unit.unitsOf([]);

const converted = (result: ReturnType<typeof Unit.convert>) =>
  Result.match(result, { onSuccess: show, onFailure: ({ code }) => code });

describe("converting within a category", () => {
  it.each([
    [quantity("2", "DZN"), "EA", "24 EA"],
    [quantity("1", "LBR"), "ONZ", "16 ONZ"],
    [quantity("1.5", "HUR"), "MIN", "90 MIN"],
    [quantity("6", "EA"), "DZN", "catalogue.inexact-conversion"],
    [quantity("1", "FOT"), "YRD", "catalogue.inexact-conversion"],
    [quantity("1", "KGM"), "LTR", "catalogue.undefined-conversion"],
    [quantity("1", "XBX"), "EA", "catalogue.undefined-conversion"],
    [quantity("1", "XBX"), "XCT", "catalogue.undefined-conversion"],
    [quantity("1", "EA"), "NOPE", "catalogue.unknown-unit"],
  ])("%s", (from, to, expected) => {
    expect(converted(Unit.convert(units, from, unit(to)))).toBe(expected);
  });

  it("rounds to the unit's decimals as asked", () => {
    const third = quantity("1", "FOT");
    expect(
      Array.map(["floor", "ceil"] as const, (rounding) =>
        converted(Unit.convert(units, third, unit("YRD"), { rounding })),
      ),
    ).toEqual(["0.333333 YRD", "0.333334 YRD"]);
  });

  it("comes back to the same quantity whenever the way there is exact", () => {
    const { true: strayed = [], false: kept = [] } = Object.groupBy(
      Array.flatMap(Unit.standard, (from) =>
        Array.flatMap(Unit.standard, (to) =>
          Array.flatMap(["0.7", "1", "-12", "1000000"], (amount) => {
            const start = quantity(amount, from.code);
            const there = Unit.convert(units, start, to.code);
            const back = Result.flatMap(there, (value) => Unit.convert(units, value, from.code));
            return Result.isSuccess(there)
              ? [
                  {
                    trip: `${show(start)} by ${to.code}`,
                    back: converted(back),
                    start: show(start),
                  },
                ]
              : [];
          }),
        ),
      ),
      ({ back, start }) => (back === start ? "false" : "true"),
    );
    expect(strayed).toEqual([]);
    expect(kept.length).toBeGreaterThan(200);
  });
});

describe("a product's own conversions", () => {
  const packaging = {
    baseUnit: unit("EA"),
    packs: [
      { unit: unit("XBX"), factor: decimal("12") },
      { unit: unit("DZN"), factor: decimal("13") },
      { unit: unit("KGM"), factor: decimal("4") },
    ],
  };

  it.each([
    ["a pack", quantity("2", "XBX"), "EA", "24 EA"],
    ["its own dozen, not the category's", quantity("2", "DZN"), "EA", "26 EA"],
    ["one pack to another", quantity("13", "XBX"), "DZN", "12 DZN"],
    ["a unit of a pack's category", quantity("500", "GRM"), "EA", "2 EA"],
    ["a unit of the base unit's category", quantity("2", "PR"), "EA", "4 EA"],
    ["what neither side ties to the product", quantity("1", "MTR"), "CMT", "100 CMT"],
  ])("converts %s", (_name, from, to, expected) => {
    expect(converted(Unit.convert(units, from, unit(to), { packaging }))).toBe(expected);
  });
});

describe("a GTIN", () => {
  it.each([
    ["96385074", true],
    ["036000291452", true],
    ["4006381333931", true],
    ["10614141000415", true],
    ["4006381333932", false],
    ["40063813339", false],
    ["400638133393a", false],
  ])("%s", (text, expected) => {
    expect(Barcode.isGtin(text)).toBe(expected);
  });
});
