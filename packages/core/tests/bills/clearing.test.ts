/** Unit: what bills have of an order's goods, and what is put right once that is not what they came at. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Bill from "../../src/bills/Bill.ts";
import { adjustmentOf, billedOf } from "../../src/bills/internal/clearing.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as PurchaseOrder from "../../src/purchasing/PurchaseOrder.ts";
import * as Rounding from "../../src/Rounding.ts";
import * as Conversion from "../../src/tax/Conversion.ts";
import { decimal, money, quantity } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const policy = new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 });

describe("what bills clear is put right", () => {
  // [received, at, billed, at, by]
  it.effect.each([
    ["when all was billed, at whatever price", ["10", "40", "10", "44"], "-4"],
    ["for the share that was billed", ["3", "10", "1", "3.5"], "-0.17"],
    ["not before anything is billed", ["3", "10", "0", "0"], "0"],
    ["not before the goods come", ["0", "0", "10", "45"], "0"],
    ["for what came of a bill ahead of it", ["4", "16", "10", "45"], "-2"],
    ["not for a credit note ahead of its bill", ["3", "10", "-1", "-4"], "0"],
    ["for goods that went back worth more, and were credited", ["0", "-10", "0", "0"], "-10"],
    ["not when more went back than came", ["-1", "-4", "1", "4"], "0"],
  ] as const)("%s", ([, [received, value, billed, billedValue], expected]) =>
    Effect.sync(() => {
      const goods = {
        received: decimal(received),
        value: decimal(value),
        billed: decimal(billed),
        billedValue: decimal(billedValue),
      };
      expect(BigDecimal.format(adjustmentOf(goods, policy))).toBe(expected);
    }),
  );
});

describe("what bills have of a line's goods", () => {
  const order = PurchaseOrder.PurchaseOrderId.make("0190a6e4-1c2d-7abc-8def-0000000000e1");
  const other = PurchaseOrder.PurchaseOrderId.make("0190a6e4-1c2d-7abc-8def-0000000000e2");

  it.effect("is that of approved bills less credits, by the piece, and without freight", () =>
    Effect.gen(function* () {
      // Ordered by the box of twelve.
      const line = new PurchaseOrder.OrderLine({
        ...fieldsOf(yield* sampleOf(PurchaseOrder.OrderLine)),
        contents: Option.some(quantity("12")),
      });
      const sample = yield* sampleOf(Bill.Bill);
      const charge = yield* sampleOf(Bill.BillLine);
      const billOf = (
        over: Pick<Bill.Bill, "kind" | "status">,
        lines: ReadonlyArray<
          readonly [PurchaseOrder.PurchaseOrderId, Bill.Part, boxes: string, net: string]
        >,
      ) =>
        new Bill.Bill({
          ...fieldsOf(sample),
          ...over,
          lines: Array.map(
            lines,
            ([orderId, part, boxes]) =>
              new Bill.BillLine({
                ...fieldsOf(charge),
                order: Option.some({ orderId, lineId: line.id, part }),
                quantity: quantity(boxes, "BOX"),
              }),
          ),
          base: new Conversion.Conversion({
            ...fieldsOf(sample.base),
            lines: Array.map(lines, ([, , , net]) => ({ id: charge.id, net: money(net) })),
          }),
        });
      const { billed, billedValue } = billedOf(
        [
          billOf({ kind: "bill", status: "approved" }, [
            [order, "goods", "3", "30"],
            [order, "freight", "3", "5"],
            [other, "goods", "7", "70"],
          ]),
          billOf({ kind: "credit", status: "approved" }, [[order, "goods", "1", "9"]]),
          billOf({ kind: "bill", status: "submitted" }, [[order, "goods", "2", "20"]]),
          billOf({ kind: "bill", status: "voided" }, [[order, "goods", "2", "20"]]),
        ],
        order,
        line,
      );
      expect(Array.map([billed, billedValue], BigDecimal.format)).toEqual(["24", "21"]);
    }),
  );
});
