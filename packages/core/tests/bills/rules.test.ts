/** Unit: what a line takes from the order it is for, and how an approval ends. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Bill from "../../src/bills/Bill.ts";
import * as Rules from "../../src/bills/internal/rules.ts";
import * as Currency from "../../src/Currency.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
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
