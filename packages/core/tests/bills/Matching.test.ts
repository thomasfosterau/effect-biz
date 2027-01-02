/** Unit: what is let through of a bill, and what waits for somebody. */
import { it } from "@effect/vitest";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import type * as Bill from "../../src/bills/Bill.ts";
import * as Matching from "../../src/bills/Matching.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as Money from "../../src/Money.ts";
import * as Percentage from "../../src/Percentage.ts";
import * as PurchaseOrder from "../../src/purchasing/PurchaseOrder.ts";

const aud = Currency.make("AUD");
const desk = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-000000000001");
const lamp = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-000000000002");

const ordered = (given: Partial<Matching.Ordered> = {}): Matching.Ordered => ({
  lineId: desk,
  received: Decimal.make("10"),
  netPrice: Money.make(Decimal.make("100"), aud),
  freight: Option.some(Money.make(Decimal.make("50"), aud)),
  billed: Decimal.zero,
  freightBilled: Decimal.zero,
  ...given,
});

const line = (
  quantity: string,
  net: string,
  part: Bill.Part = "goods",
  lineId = desk,
): Matching.Billed => ({
  order: Option.some({ lineId, part }),
  quantity: Decimal.make(quantity),
  net: Decimal.make(net),
});

const allowing = (quantity: string, price: string, amount: string): Matching.Tolerances => ({
  quantity: new Percentage.Percentage({ value: Decimal.make(quantity) }),
  price: new Percentage.Percentage({ value: Decimal.make(price) }),
  amount: Decimal.make(amount),
});

const reasons = (
  lines: ReadonlyArray<Matching.Billed>,
  orders: ReadonlyArray<Matching.Ordered> = [ordered()],
  tolerances = Matching.none,
) => Matching.match(lines, orders, tolerances).map(({ reason }) => reason);

describe("match", () => {
  it("lets through what was received at the price agreed, or for less", () => {
    expect(reasons([line("10", "1000"), line("0", "50", "freight")])).toEqual([]);
    expect(reasons([line("4", "350")])).toEqual([]);
  });

  it("counts what other bills have, and every line of this one, for a line together", () => {
    const before = [ordered({ billed: Decimal.make("6") })];
    expect(reasons([line("4", "400")], before)).toEqual([]);
    expect(reasons([line("3", "300"), line("2", "200")], before)).toEqual(["quantity"]);
    expect(
      reasons([line("0", "1", "freight")], [ordered({ freightBilled: Decimal.make("50") })]),
    ).toEqual(["freight"]);
  });

  it("allows a share more, to the very limit", () => {
    const some = allowing("10", "5", "0");
    expect(reasons([line("11", "1155")], undefined, some)).toEqual([]);
    expect(reasons([line("11.01", "1101")], undefined, some)).toEqual(["quantity"]);
    expect(reasons([line("10", "1050.01")], undefined, some)).toEqual(["price"]);
  });

  it("asks nobody about a small amount, whatever share it is", () => {
    const small = allowing("0", "0", "2");
    expect(reasons([line("10", "1002")], undefined, small)).toEqual([]);
    expect(reasons([line("10", "1002.01")], undefined, small)).toEqual(["price"]);
  });

  it("takes less than a cent a line for rounding, and a whole one for dearer", () => {
    const thirds = [
      ordered({ netPrice: Money.make(Decimal.make("33.333"), Currency.make("AUD")) }),
    ];
    expect(reasons([line("3", "100")], thirds)).toEqual([]);
    expect(reasons([line("3", "100.01")], thirds)).toEqual(["price"]);
    expect(reasons([line("1", "33.34"), line("1", "33.34")], thirds)).toEqual([]);
  });

  it("finds a dearer line that a cheaper one would hide", () => {
    const both = [ordered(), ordered({ lineId: lamp })];
    expect(
      Matching.match([line("1", "150"), line("1", "50", "goods", lamp)], both, Matching.none),
    ).toMatchObject([{ reason: "price", orderLineId: Option.some(desk) }]);
  });

  it("lets nothing through that was not ordered, however small", () => {
    const generous = allowing("100", "100", "1000");
    const loose = { ...line("1", "1"), order: Option.none() };
    expect(reasons([loose], undefined, generous)).toEqual(["no-order"]);
    expect(reasons([line("1", "1", "goods", lamp)], undefined, generous)).toEqual(["no-order"]);
  });

  it("takes freight that was never agreed for dearer, and not for nothing", () => {
    const free = [ordered({ freight: Option.none() })];
    expect(reasons([line("0", "10", "freight")], free, allowing("0", "50", "0"))).toEqual([
      "freight",
    ]);
  });
});

describe("matchCredit", () => {
  const back = (given: Partial<Matching.Returned> = {}): Matching.Returned => ({
    lineId: desk,
    returned: Decimal.make("3"),
    credited: Decimal.zero,
    netPrice: Money.make(Decimal.make("100"), aud),
    ...given,
  });
  const off = (
    lines: ReadonlyArray<Matching.Billed>,
    returned = back(),
    tolerances = Matching.none,
  ) => Matching.matchCredit(lines, [returned], tolerances).map(({ reason }) => reason);

  it("lets through some of what went back, for what it cost or more", () => {
    expect(off([line("3", "300")])).toEqual([]);
    expect(off([line("1", "120"), line("0", "20", "freight")])).toEqual([]);
  });

  it("finds more than went back, with what other credits have, and less than it cost", () => {
    expect(off([line("2", "200"), line("2", "200")])).toEqual(["quantity"]);
    expect(off([line("2", "200")], back({ credited: Decimal.make("2") }))).toEqual(["quantity"]);
    expect(off([line("3", "299.99")])).toEqual(["price"]);
    expect(off([line("1", "100", "goods", lamp)])).toEqual(["no-order"]);
  });

  it("allows a share, or a small amount, to the very limit", () => {
    expect(off([line("3", "285")], undefined, allowing("0", "5", "0"))).toEqual([]);
    expect(off([line("3", "284.99")], undefined, allowing("0", "5", "0"))).toEqual(["price"]);
    expect(off([line("3", "298")], undefined, allowing("0", "0", "2"))).toEqual([]);
    expect(off([line("3.3", "330")], undefined, allowing("10", "0", "0"))).toEqual([]);
  });

  it("takes less than a cent a line for rounding", () => {
    const thirds = back({ netPrice: Money.make(Decimal.make("33.337"), aud) });
    expect(off([line("1", "33.33")], thirds)).toEqual([]);
    expect(off([line("1", "33.32")], thirds)).toEqual(["price"]);
  });
});
