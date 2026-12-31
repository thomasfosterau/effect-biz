/** The tables of an order's status, row by row. */
import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import { ordersSuite } from "./ordersSuite.ts";
import { memory } from "./suites.ts";
import { decimal, quantity } from "./fixtures.ts";

ordersSuite(memory);

type Row = Pick<SalesOrder.OrderLine, "kind" | "parts" | "quantity">;

const part = (amount: string, done: Partial<Record<SalesOrder.Stage, string>> = {}) => ({
  variantId: Option.none(),
  productId: Option.none(),
  quantity: quantity(amount),
  reserved: decimal(done.reserved ?? "0"),
  picked: decimal(done.picked ?? "0"),
  shipped: decimal(done.shipped ?? "0"),
  delivered: decimal(done.delivered ?? "0"),
});

const line = (
  amount: string,
  parts: ReadonlyArray<SalesOrder.Part>,
  kind: Row["kind"] = "goods",
): Row => ({ kind, quantity: quantity(amount), parts });

const open = line("2", [part("2")]);
const reserved = line("2", [part("2", { reserved: "2" })]);
const picked = line("2", [part("2", { picked: "1" })]);
const shipped = line("2", [part("2", { shipped: "2" })]);
const cancelled = line("0", [part("0")]);

describe("a line's status", () => {
  it.each<[string, Row, SalesOrder.LineStatus]>([
    ["nothing done", open, "open"],
    ["only reserved", reserved, "open"],
    ["some picked", picked, "in-fulfilment"],
    ["some shipped", line("2", [part("2", { shipped: "1" })]), "in-fulfilment"],
    ["all shipped", shipped, "fulfilled"],
    ["all of a dropship shipped", line("2", shipped.parts, "dropship"), "fulfilled"],
    [
      "a service partly done",
      line("2", [part("2", { delivered: "1" })], "service"),
      "in-fulfilment",
    ],
    ["a service done", line("2", [part("2", { delivered: "2" })], "service"), "fulfilled"],
    [
      "a kit short of one component",
      line("2", [part("4", { shipped: "4" }), part("2", { shipped: "1" })], "kit"),
      "in-fulfilment",
    ],
    [
      "a whole kit",
      line("2", [part("4", { shipped: "4" }), part("2", { shipped: "2" })], "kit"),
      "fulfilled",
    ],
    ["nothing left", cancelled, "cancelled"],
  ])("with %s", (_, given, status) => {
    expect(SalesOrder.lineStatusOf(given)).toBe(status);
  });
});

describe("an order's status", () => {
  const mark = Option.some({ at: DateTime.makeUnsafe(0), by: "ana", reason: Option.none() });
  const holdOf = (isReleased: boolean): SalesOrder.Hold => ({
    id: SalesOrder.HoldId.make("0190a6e4-1c2d-7abc-8def-0000000000e1"),
    kind: "manual",
    reason: Option.none(),
    placed: { at: DateTime.makeUnsafe(0), by: "ana" },
    released: isReleased ? Option.some({ at: DateTime.makeUnsafe(0), by: "ana" }) : Option.none(),
  });
  const order = (
    lines: ReadonlyArray<Row>,
    marks: Partial<Omit<SalesOrder.StatusSource, "lines">> = {},
  ) =>
    SalesOrder.statusOf({
      cancelled: Option.none(),
      closed: Option.none(),
      confirmed: mark,
      holds: [],
      ...marks,
      lines,
    });

  it.each<[string, SalesOrder.Status, SalesOrder.Status]>([
    ["cancelled, before all else", order([open], { cancelled: mark, closed: mark }), "cancelled"],
    ["closed", order([shipped], { closed: mark, holds: [holdOf(false)] }), "closed"],
    ["not confirmed", order([open], { confirmed: Option.none() }), "draft"],
    ["held", order([shipped], { holds: [holdOf(true), holdOf(false)] }), "on-hold"],
    ["released", order([open], { holds: [holdOf(true)] }), "confirmed"],
    ["every line fulfilled or cancelled", order([shipped, cancelled]), "fulfilled"],
    ["one line fulfilled", order([shipped, open]), "in-fulfilment"],
    ["one line begun", order([picked, open]), "in-fulfilment"],
    ["only reserved", order([reserved, open]), "confirmed"],
    ["nothing done", order([open]), "confirmed"],
  ])("when %s", (_, status, expected) => {
    expect(status).toBe(expected);
  });
});

describe("a line's progress", () => {
  it("counts whole kits, and parts of a line sold in another unit", () => {
    const shown = Array.map(
      [
        line("3", [part("6", { shipped: "5" }), part("3", { shipped: "3" })], "kit"),
        // Two dozen, as 24 of each.
        line("2", [part("24", { shipped: "6" })]),
        line("1", [part("3", { shipped: "3" })]),
      ],
      (each) => BigDecimal.format(SalesOrder.progressOf(each, "shipped")),
    );
    expect(shown).toEqual(["2", "0.5", "1"]);
  });
});
