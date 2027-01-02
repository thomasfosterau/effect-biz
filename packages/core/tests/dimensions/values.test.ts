/** Unit: what is checked of a dimension and its values, whoever keeps them. */
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as DimensionSet from "../../src/DimensionSet.ts";
import * as Dimension from "../../src/dimensions/Dimension.ts";
import * as DimensionValue from "../../src/dimensions/DimensionValue.ts";

const day = (date: string) => CalendarDate.CalendarDate.make(date);
const june = day("2026-06-30");
const july = day("2026-07-01");

const refusalOf = <A>(result: Result.Result<A, { readonly code: string }>) =>
  Option.map(Result.getFailure(result), ({ code }) => code);

describe("the days of a dimension", () => {
  const dimension = ([validFrom, validTo]: ReadonlyArray<unknown>) =>
    Schema.decodeUnknownSync(Dimension.Dimension)({
      id: "0190a6e4-1c2d-7abc-8def-0000000000d1",
      code: "project",
      name: "Project",
      level: "line",
      validFrom,
      validTo,
      audit: {
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        createdBy: "test",
        updatedAt: "2026-01-01T00:00:00.000Z",
        updatedBy: "test",
        archivedAt: null,
      },
    });

  it.each([
    [[null, null], true],
    [["2026-06-30", "2026-06-30"], true],
    [["2026-07-01", null], false],
    [[null, "2026-06-29"], false],
  ])("from and to %j have 30 June: %j", (dates, expected) => {
    expect(Dimension.isUsableOn(dimension(dates), june)).toBe(expected);
  });

  it("do not end before they begin", () => {
    const dates = (from: CalendarDate.CalendarDate, to: CalendarDate.CalendarDate) =>
      refusalOf(Dimension.check({ validFrom: Option.some(from), validTo: Option.some(to) }));
    expect(dates(june, june)).toEqual(Option.none());
    expect(dates(july, june)).toEqual(Option.some("dimensions.dates-reversed"));
  });
});

describe("a value that another takes the place of", () => {
  const valueOf = (end: number) =>
    DimensionSet.ValueId.make(`0190a6e4-1c2d-7abc-8def-00000000000${end}`);

  it("has a last day", () => {
    const replaced = {
      code: "A",
      validFrom: Option.none(),
      validTo: Option.none(),
      replacedById: Option.some(valueOf(1)),
    };
    expect(refusalOf(DimensionValue.check(replaced))).toEqual(
      Option.some("dimensions.replaced-without-end"),
    );
    expect(refusalOf(DimensionValue.check({ ...replaced, validTo: Option.some(june) }))).toEqual(
      Option.none(),
    );
  });

  it("is what took its place in turn, as far as the day goes", () => {
    const values = [
      { id: valueOf(2), validTo: Option.none(), replacedById: Option.none() },
      { id: valueOf(1), validTo: Option.some(july), replacedById: Option.some(valueOf(2)) },
      { id: valueOf(0), validTo: Option.some(june), replacedById: Option.some(valueOf(1)) },
    ];
    const on = (date: string) => DimensionValue.currentOf(values, valueOf(0), day(date));
    expect([on("2026-06-30"), on("2026-07-01"), on("2026-07-02")]).toEqual([
      valueOf(0),
      valueOf(1),
      valueOf(2),
    ]);
    expect(DimensionValue.currentOf(values, valueOf(3), july)).toBe(valueOf(3));
  });
});
