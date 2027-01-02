/** Unit: what a line takes from the order it is for, what is billed of it, and how an approval and a dispute end. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Bill from "../../src/bills/Bill.ts";
import * as Rules from "../../src/bills/internal/rules.ts";
import * as Matching from "../../src/bills/Matching.ts";
import * as Currency from "../../src/Currency.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import * as Rate from "../../src/Rate.ts";
import * as Calculation from "../../src/tax/Calculation.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Document from "../../src/purchasing/Document.ts";
import * as MatchData from "../../src/purchasing/MatchData.ts";
import * as PurchaseOrder from "../../src/purchasing/PurchaseOrder.ts";
import * as ApprovalRequest from "../../src/workflow/ApprovalRequest.ts";
import { money, percent, quantity, show } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const each = (amount: string) => quantity(amount);

const lineId = Bill.LineId.make("0190a6e4-1c2d-7abc-8def-0000000000b1");

/** A sent order for ten at 4 dollars, a quarter off, and what its supplier may bill. */
const ordered = Effect.fn("ordered")(function* () {
  const sample = yield* sampleOf(MatchData.MatchData);
  const line: MatchData.MatchLine = {
    ...(yield* sampleOf(MatchData.MatchLine)),
    description: "Mugs",
    ordered: each("10"),
    unitPrice: money("4"),
    discount: Option.some(percent("25")),
    freight: Option.none(),
  };
  const currency = Currency.make("AUD");
  const order: MatchData.MatchData = { ...sample, currency, status: "sent", lines: [line] };
  const { companyId, supplierId, orderId } = order;
  const link = (part: Bill.Part): Bill.OrderLink => ({ orderId, lineId: line.lineId, part });

  return {
    order,
    link,
    enter: (input: Partial<Bill.LineInput>, over: Partial<Bill.OrderLink> = {}) =>
      Rules.lineOf(
        { companyId, supplierId, currency },
        lineId,
        { order: { ...link("goods"), ...over }, quantity: each("3"), ...input },
        [order],
        "half-from-zero",
      ),
  };
});

const outcomeOf = (line: ReturnType<typeof Rules.lineOf>) =>
  Result.match(line, {
    onSuccess: ({ unitPrice, discount, amount }) =>
      `${show(unitPrice)}, ${Option.isSome(discount) ? "less" : "full"}: ${show(amount)}`,
    onFailure: (error) => ("code" in error ? error.code : error._tag),
  });

describe("a line for an order", () => {
  it.effect.each([
    ["agreed", {}, "4 AUD, less: 9 AUD"],
    ["its own price", { unitPrice: money("5") }, "5 AUD, full: 15 AUD"],
    ["its own total", { amount: money("8.99") }, "4 AUD, less: 8.99 AUD"],
    ["a fraction of a cent", { amount: money("8.995") }, "core.money-scale"],
    ["another currency", { unitPrice: money("5", Currency.make("USD")) }, "ValidationError"],
    ["another unit", { quantity: quantity("3", "KGM") }, "ValidationError"],
  ] as const)("is charged as %s", ([, input, expected]) =>
    Effect.map(ordered(), ({ enter }) => expect(outcomeOf(enter(input))).toBe(expected)),
  );

  it.effect("needs a price for freight that the order says nothing of", () =>
    Effect.gen(function* () {
      const { enter } = yield* ordered();
      const freight = { part: "freight" } as const;
      expect(outcomeOf(enter({}, freight))).toBe("ValidationError");
      // The freight is counted in whatever unit the supplier wrote.
      const given = { unitPrice: money("20"), quantity: quantity("1", "KGM") };
      expect(outcomeOf(enter(given, freight))).toBe("20 AUD, full: 20 AUD");
    }),
  );

  it.effect("is of a line that the order has", () =>
    Effect.gen(function* () {
      const { enter } = yield* ordered();
      const other = PurchaseOrder.LineId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");
      expect(outcomeOf(enter({}, { lineId: other }))).toBe("NotFound");
      const order = PurchaseOrder.PurchaseOrderId.make("0190a6e4-1c2d-7abc-8def-0000000000b3");
      expect(outcomeOf(enter({}, { orderId: order }))).toBe("NotFound");
    }),
  );
});

/** A bill of 3 of the order's goods in two lines, for 9 dollars, and 20 for freight. */
const billed = Effect.fn("billed")(function* (rate: string) {
  const { link, enter, order } = yield* ordered();
  const sample = yield* sampleOf(Bill.Bill);
  const inputs = [
    [{ quantity: each("1") }, {}],
    [{ quantity: each("2") }, {}],
    [{ quantity: each("1"), unitPrice: money("20") }, { part: "freight" }],
  ] as const;
  const lines = yield* Effect.forEach(
    inputs,
    ([input, over], index) =>
      Effect.map(
        Effect.fromResult(enter(input, over)),
        (line) =>
          new Bill.BillLine({
            ...fieldsOf(line),
            id: Bill.LineId.make(`0190a6e4-1c2d-7abc-8def-0000000000c${index}`),
          }),
      ),
    { concurrency: 1 },
  );
  const taxed = yield* sampleOf(Calculation.Calculation.fields.codes.value);
  const bill = new Bill.Bill({
    ...fieldsOf(sample),
    kind: "bill",
    lines,
    tax: new Calculation.Calculation({
      ...fieldsOf(sample.tax),
      lines: Array.map(lines, ({ id, amount }) => ({ ...taxed, id, net: amount })),
    }),
    base: new Conversion.Conversion({
      ...fieldsOf(sample.base),
      rate: new ExchangeRate.ExchangeRate({
        ...fieldsOf(sample.base.rate),
        rate: new Rate.Rate({ value: Decimal.make(rate) }),
      }),
    }),
  });

  return { bill, order, lineId: link("goods").lineId };
});

const countOf = (lines: ReadonlyArray<Rules.Tallied>) =>
  Array.map(lines, ({ quantity: goods, freight }) => [
    BigDecimal.format(goods),
    BigDecimal.format(freight),
  ]);

describe("what approved bills have of an order", () => {
  it.effect("goes up with a bill, and down when it is voided or credited", () =>
    Effect.gen(function* () {
      const { bill, order } = yield* billed("1");
      const once = Rules.tallied([], bill, order.orderId, "counts");
      expect(countOf(once)).toEqual([["3", "20"]]);
      const twice = Rules.tallied(once, bill, order.orderId, "counts");
      expect(countOf(twice)).toEqual([["6", "40"]]);
      const credit = new Bill.Bill({ ...fieldsOf(bill), kind: "credit" });
      expect(countOf(Rules.tallied(twice, credit, order.orderId, "counts"))).toEqual([["3", "20"]]);
      expect(countOf(Rules.tallied(twice, bill, order.orderId, "no-longer-counts"))).toEqual([
        ["3", "20"],
      ]);
      const other = PurchaseOrder.PurchaseOrderId.make("0190a6e4-1c2d-7abc-8def-0000000000b3");
      expect(Rules.tallied([], bill, other, "counts")).toEqual([]);
    }),
  );

  it.effect("is off what may be billed, whoever knows more of it", () =>
    Effect.gen(function* () {
      const { bill, order, lineId: orderLineId } = yield* billed("1.5");
      /** What is off when 10 came, and the order and the approved bills have some already. */
      const reasons = (known: string, ours: string, freight: string, amount: string) =>
        Array.map(
          Rules.mismatchesOf(
            bill,
            [
              {
                ...order,
                lines: Array.map(order.lines, (line) => ({
                  ...line,
                  received: Decimal.make("10"),
                  returned: Decimal.zero,
                  billed: Decimal.make(known),
                  netPrice: money("3"),
                  freight: Option.some(money("20")),
                })),
              },
            ],
            [
              {
                lineId: orderLineId,
                quantity: Decimal.make(ours),
                freight: Decimal.make(freight),
              },
            ],
            { ...Matching.none, amount: Decimal.make(amount) },
          ),
          ({ reason }) => reason,
        );
      expect(reasons("7", "7", "0", "0")).toEqual([]);
      expect(reasons("8", "0", "0", "0")).toEqual(["quantity"]);
      expect(reasons("0", "8", "0", "0")).toEqual(["quantity"]);
      // 2 dollars too many are 3 of the company's own.
      expect(reasons("0", "0", "2", "2.9")).toEqual(["freight"]);
      expect(reasons("0", "0", "2", "3")).toEqual([]);
    }),
  );
});

describe("the return that a credit note is for", () => {
  const returnId = Document.PurchaseReturnId.make("0190a6e4-1c2d-7abc-8def-0000000000e1");
  const other = Document.PurchaseReturnId.make("0190a6e4-1c2d-7abc-8def-0000000000e2");

  it.effect.each([
    ["credit", returnId, "credit", "found"],
    ["credit", returnId, "replacement", "bills.return-replaced"],
    ["credit", other, "credit", "NotFound"],
    ["bill", returnId, "credit", "ValidationError"],
  ] as const)("of a %s, among its orders' own", ([kind, named, resolution, expected]) =>
    Effect.gen(function* () {
      const { order } = yield* ordered();
      const found = Rules.returnedOf({ kind, returnId: Option.some(named) }, [
        { ...order, returns: [{ returnId, resolution, lines: [] }] },
      ]);
      expect(
        Result.match(found, {
          onSuccess: (back) => (Option.isSome(back) ? "found" : "none"),
          onFailure: (error) => ("code" in error ? error.code : error._tag),
        }),
      ).toBe(expected);
    }),
  );
});

describe("a decision on a bill", () => {
  const request = ApprovalRequest.RequestId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");
  const another = ApprovalRequest.RequestId.make("0190a6e4-1c2d-7abc-8def-0000000000d2");
  const stamp = { at: audit.updatedAt, by: "bo" };

  /** A bill that waits for the request, once it was decided. */
  const decide = (verdict: Rules.Verdict) =>
    Effect.map(sampleOf(Bill.Bill), (sample) => {
      const waiting = Rules.derived({
        ...fieldsOf(sample),
        submission: Option.some({ requestId: request, at: stamp.at, by: "ana" }),
        approved: Option.none(),
        voided: Option.none(),
      });
      const { next, events } = Rules.settled(waiting, verdict, stamp);
      return [
        next.status,
        ...Array.map(events, (event) => event({ kind: Bill.ENTITY, id: next.id, version: 1 }).type),
      ];
    });

  it.effect.each([
    ["approved", ["approved", "bills.bill.approved"]],
    ["rejected", ["draft", "bills.bill.rejected"]],
    ["withdrawn", ["draft", "bills.bill.updated"]],
  ] as const)("once %s", ([outcome, expected]) =>
    Effect.gen(function* () {
      expect(yield* decide({ requestId: request, outcome })).toEqual(expected);
      // An answer to an earlier request comes too late.
      expect(yield* decide({ requestId: another, outcome })).toEqual(["submitted"]);
    }),
  );
});

describe("a disputed bill", () => {
  const stamp = { at: audit.updatedAt, by: "bo" };
  const none = Option.none();

  it.effect("still counts, until the dispute ends or it is voided", () =>
    Effect.gen(function* () {
      const bill = Rules.derived({
        ...fieldsOf(yield* sampleOf(Bill.Bill)),
        submission: none,
        approved: Option.some({ ...stamp, reason: none }),
        voided: none,
        disputed: none,
      });
      const { next: disputed } = Rules.disputed(bill, "Broken on arrival", stamp);
      expect([Rules.isCounted(disputed), Option.isSome(disputed.disputed)]).toEqual([true, true]);
      const { next: right } = Rules.undisputed(disputed);
      expect([Rules.isCounted(right), Option.isSome(right.disputed)]).toEqual([true, false]);
      const { next: wrong } = Rules.voided(disputed, none, stamp);
      expect([Rules.isCounted(wrong), Option.isSome(wrong.disputed)]).toEqual([false, false]);
    }),
  );
});
