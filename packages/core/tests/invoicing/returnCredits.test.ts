/** Unit: how what came back of an order is spread over its invoices. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as CreditNote from "../../src/invoicing/CreditNote.ts";
import * as Document from "../../src/invoicing/Document.ts";
import * as Invoice from "../../src/invoicing/Invoice.ts";
import * as ReturnCredits from "../../src/invoicing/internal/returnCredits.ts";
import * as Line from "../../src/sales/Line.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesReturn from "../../src/sales/SalesReturn.ts";
import { decimal, money, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-0000000000${last}`;
const orderId = SalesOrder.SalesOrderId.make(idOf("01"));
const chairs = Line.LineId.make(idOf("11"));
const desks = Line.LineId.make(idOf("12"));

type Back = readonly [Line.LineId, string, SalesReturn.Disposition];

/** What to credit for a return: how much of each line came back and why, what that was sold for, and the fee. */
const wantedFor = Effect.fnUntraced(function* (
  back: ReadonlyArray<Back>,
  charges: ReadonlyArray<readonly [Line.LineId, string, string]>,
  fee: string,
) {
  const sample = yield* sampleOf(SalesReturn.ReturnLine);

  return yield* Effect.fromResult(
    ReturnCredits.wantedOf({
      lines: Array.map(back, ([lineId, received, disposition]) => ({
        ...sample,
        lineId,
        received: decimal(received),
        disposition,
      })),
      credit: Option.some({
        charges: Array.map(charges, ([lineId, count, amount]) => ({
          lineId,
          quantity: decimal(count),
          amount: money(amount),
        })),
        fee: money(fee),
        total: money("0"),
      }),
    }),
  );
});

/** An invoice with one line, for so many chairs that come to so much. */
const invoiceFor = Effect.fnUntraced(function* (
  last: string,
  count: Option.Option<string>,
  amount: string,
) {
  const line = new Document.Line({
    ...fieldsOf(yield* sampleOf(Document.Line)),
    id: Document.LineId.make(idOf(last)),
    quantity: Option.map(count, (each) => quantity(each)),
    unitPrice: Option.none(),
    amount: money(amount),
    source: Option.some({
      document: { entityKind: SalesOrder.ENTITY, entityId: orderId },
      lineId: chairs,
    }),
  });

  return { id: Invoice.InvoiceId.make(idOf(last)), lines: [line] };
});

/** Takes what is wanted from each invoice in turn: the lines of each, and whether anything is left. */
const spread = (
  invoices: ReadonlyArray<Effect.Success<ReturnType<typeof invoiceFor>>>,
  wanted: ReadonlyArray<ReturnCredits.Wanted>,
  notes: ReadonlyArray<ReturnCredits.Noted> = [],
) => {
  const { taken, left } = Array.reduce(
    invoices,
    { taken: Array.empty<ReadonlyArray<string>>(), left: wanted },
    (so, invoice) => {
      const found = ReturnCredits.takeFrom(orderId, invoice, notes, so.left);
      return {
        left: found.left,
        taken: [
          ...so.taken,
          Array.map(
            found.lines,
            (line) =>
              `${line.quantity === undefined ? "-" : BigDecimal.format(line.quantity.amount)} for ${
                line.amount === undefined ? "-" : show(line.amount)
              }`,
          ),
        ],
      };
    },
  );
  return { taken, isLeft: ReturnCredits.isLeft(left) };
};

const netsOf = Array.map(({ net }: ReturnCredits.Wanted) => BigDecimal.format(net));

describe("what to credit for a return", () => {
  it.effect("keeps the fee of what is restocked, and of nothing else", () =>
    Effect.gen(function* () {
      // Two chairs of three are restocked, and the desk is thrown away.
      const back: ReadonlyArray<Back> = [
        [chairs, "2", "restock"],
        [chairs, "1", "scrap"],
        [chairs, "5", "repair"],
        [desks, "1", "scrap"],
      ];
      const charges = [
        [chairs, "3", "30"],
        [desks, "1", "100"],
      ] as const;
      expect(netsOf(yield* wantedFor(back, charges, "2"))).toEqual(["28", "100"]);
      expect(netsOf(yield* wantedFor(back, charges, "0"))).toEqual(["30", "100"]);
    }),
  );

  it.effect("is spread to the cent when it comes from several invoices", () =>
    Effect.gen(function* () {
      const invoices = [
        yield* invoiceFor("21", Option.some("1"), "3.33"),
        yield* invoiceFor("22", Option.some("1"), "3.33"),
        yield* invoiceFor("23", Option.some("1"), "3.34"),
      ];
      const wanted = yield* wantedFor([[chairs, "3", "restock"]], [[chairs, "3", "10"]], "1");
      expect(spread(invoices, wanted)).toEqual({
        taken: [["1 for 3 AUD"], ["1 for 3 AUD"], ["1 for 3 AUD"]],
        isLeft: false,
      });
      expect(spread(invoices.slice(0, 2), wanted).isLeft).toBe(true);
    }),
  );

  it.effect("has no quantity where a milestone was billed", () =>
    Effect.gen(function* () {
      const invoices = [
        yield* invoiceFor("21", Option.none(), "4"),
        yield* invoiceFor("22", Option.none(), "6"),
      ];
      const wanted = yield* wantedFor([[chairs, "1", "scrap"]], [[chairs, "1", "5"]], "0");
      expect(spread(invoices, wanted)).toEqual({
        taken: [["- for 4 AUD"], ["- for 1 AUD"]],
        isLeft: false,
      });
    }),
  );

  it.effect("leaves what is credited already, and what is about to be", () =>
    Effect.gen(function* () {
      const invoice = yield* invoiceFor("21", Option.some("4"), "40");
      const wanted = yield* wantedFor([[chairs, "2", "scrap"]], [[chairs, "2", "20"]], "0");
      const sample = yield* sampleOf(CreditNote.CreditNote);
      const key = Document.RequestKey.make("sales.return/1/1");
      const noteFor = (
        status: Invoice.Status,
        requestKey: Option.Option<Document.RequestKey>,
      ): ReturnCredits.Noted => ({
        ...fieldsOf(sample),
        audit: new Audit.AuditFields({ ...fieldsOf(sample.audit), archivedAt: Option.none() }),
        invoiceId: invoice.id,
        lines: Array.map(
          invoice.lines,
          (line) =>
            new Document.Line({
              ...fieldsOf(line),
              quantity: Option.some(quantity("3")),
              amount: money("30"),
            }),
        ),
        status,
        requestKey,
      });
      const takenWith = (note: ReturnCredits.Noted) => spread([invoice], wanted, [note]);
      const one = { taken: [["1 for 10 AUD"]], isLeft: true };
      const both = { taken: [["2 for 20 AUD"]], isLeft: false };
      expect(takenWith(noteFor("issued", Option.none()))).toEqual(one);
      expect(takenWith(noteFor("draft", Option.some(key)))).toEqual(one);
      expect(takenWith(noteFor("draft", Option.none()))).toEqual(both);
      expect(takenWith(noteFor("voided", Option.some(key)))).toEqual(both);

      // What was raised for the return itself is not wanted again.
      const beyond = ReturnCredits.beyond(orderId, wanted, [noteFor("voided", Option.some(key))]);
      expect(ReturnCredits.isLeft(beyond)).toBe(false);
    }),
  );
});
