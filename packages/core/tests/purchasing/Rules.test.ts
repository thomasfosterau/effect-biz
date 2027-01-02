import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Product from "../../src/catalogue/Product.ts";
import * as Company from "../../src/Company.ts";
import * as Currency from "../../src/Currency.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Party from "../../src/party/Party.ts";
import * as Document from "../../src/purchasing/Document.ts";
import type { Decided } from "../../src/internal/service.ts";
import * as MatchData from "../../src/purchasing/MatchData.ts";
import * as RequestForQuotationEvent from "../../src/purchasing/RequestForQuotationEvent.ts";
import * as Approving from "../../src/purchasing/internal/approving.ts";
import * as Orders from "../../src/purchasing/internal/orders.ts";
import * as Quoting from "../../src/purchasing/internal/quoting.ts";
import * as Returns from "../../src/purchasing/internal/returns.ts";
import * as Requisitions from "../../src/purchasing/internal/requisitions.ts";
import * as PurchaseOrder from "../../src/purchasing/PurchaseOrder.ts";
import * as PurchaseRequisition from "../../src/purchasing/PurchaseRequisition.ts";
import * as PurchaseReturn from "../../src/purchasing/PurchaseReturn.ts";
import * as RequestForQuotation from "../../src/purchasing/RequestForQuotation.ts";
import * as Rate from "../../src/Rate.ts";
import { AUD, day, decimal, money, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const usd = Currency.make("USD");
const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;

const stamp = Effect.map(Clock.currentTimeMillis, (now) => ({
  at: DateTime.makeUnsafe(now),
  by: "ana",
}));

/** A sent order for ten of something at 4 AUD each, and a box of twelve at 24. */
const sentOrder = Effect.fnUntraced(function* () {
  const sample = yield* sampleOf(PurchaseOrder.PurchaseOrder);
  const line = yield* sampleOf(PurchaseOrder.OrderLine);

  const lineOf = (id: string, wanted: Partial<PurchaseOrder.OrderLine>) =>
    Orders.changedLine(
      new PurchaseOrder.OrderLine({
        ...fieldsOf(line),
        id: PurchaseOrder.LineId.make(idOf(id)),
        kind: "goods",
        contents: Option.none(),
        discount: Option.none(),
        freight: Option.none(),
        cancelled: decimal("0"),
        billedAmount: money("0"),
        ...wanted,
      }),
      {},
      "half-from-zero",
    );
  return Orders.settled(sample, {
    currency: AUD,
    lines: [
      lineOf("1", { quantity: quantity("10"), unitPrice: money("4") }),
      lineOf("2", {
        quantity: quantity("2", "DZN"),
        contents: Option.some(quantity("12")),
        unitPrice: money("24"),
      }),
    ],
    submission: Option.none(),
    approved: Option.none(),
    rejected: Option.none(),
    sent: Option.some({ ...(yield* stamp), reason: Option.none() }),
    cancelled: Option.none(),
    closed: Option.none(),
    proposal: Option.none(),
    amendments: [],
    receipts: [],
    returns: Option.none(),
    bills: [],
    payments: Option.none(),
  });
});

const lineAt = ({ lines }: PurchaseOrder.PurchaseOrder, index: number) =>
  Effect.orDie(Effect.fromOption(Array.get(lines, index)));

const typesOf = (events: Decided<unknown>["events"]) =>
  Array.map(events, (happened) =>
    happened({ kind: "test", id: "1", version: 1 }).type.replace(/^purchasing\.[a-z]+\./, ""),
  );

const refusalOf = <A, E extends { readonly _tag: string }>(result: Result.Result<A, E>) =>
  Result.match(result, {
    onSuccess: () => "",
    onFailure: (refusal) => ("code" in refusal ? String(refusal.code) : refusal._tag),
  });

const arrival = (
  reference: string,
  { id }: Pick<PurchaseOrder.OrderLine, "id">,
  amount: string,
  {
    kind = "arrived",
    outcome = "accepted",
    unit = "EA",
  }: {
    readonly kind?: PurchaseOrder.ReceiptKind;
    readonly outcome?: PurchaseOrder.Outcome;
    readonly unit?: string;
  } = {},
): Omit<PurchaseOrder.Receipt, "at" | "by"> => ({
  kind,
  reference,
  lines: [Orders.receivedLine({ lineId: id, quantity: quantity(amount, unit), outcome })],
});

describe("an order", () => {
  it.effect("counts pieces of a box, and each delivery once", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const box = yield* lineAt(order, 1);
      const made = yield* stamp;
      const half = yield* Effect.fromResult(
        Orders.received(order, arrival("one", box, "6"), made, true),
      );
      expect((yield* lineAt(half.next, 1)).received).toEqual(decimal("0.5"));
      expect(half.next.status).toBe("partially-received");
      const again = yield* Effect.fromResult(
        Orders.received(half.next, arrival("one", box, "6"), made, true),
      );
      expect(again).toEqual({ next: half.next, events: [] });
      expect(
        refusalOf(
          Orders.received(half.next, arrival("two", box, "1", { unit: "KGM" }), made, true),
        ),
      ).toBe("purchasing.unit-mismatch");
    }),
  );

  it.effect("takes more than was ordered only from what says that it came", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const made = yield* stamp;
      const tooMany = arrival("one", line, "11");
      expect(refusalOf(Orders.received(order, tooMany, made, true))).toBe(
        "purchasing.more-than-ordered",
      );
      const { next } = yield* Effect.fromResult(Orders.received(order, tooMany, made, false));
      expect((yield* lineAt(next, 0)).received).toEqual(decimal("11"));
    }),
  );

  it.effect("holds what is to be inspected, and asks to return what is rejected", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const made = yield* stamp;
      const held = yield* Effect.fromResult(
        Orders.received(order, arrival("one", line, "4", { outcome: "held" }), made, true),
      );
      const inspected = (amount: string) =>
        Orders.received(
          held.next,
          arrival("look", line, amount, { kind: "inspected", outcome: "rejected" }),
          made,
          true,
        );
      expect(refusalOf(inspected("5"))).toBe("purchasing.more-than-held");
      const { next, events } = yield* Effect.fromResult(inspected("3"));
      expect(yield* lineAt(next, 0)).toMatchObject({
        held: decimal("1"),
        rejected: decimal("3"),
        received: decimal("0"),
      });
      expect(typesOf(events)).toEqual(["received", "return-requested"]);
    }),
  );

  it.effect("is amended down to what arrived and no further, and records what changed", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const made = yield* stamp;
      const { next } = yield* Effect.fromResult(
        Orders.received(order, arrival("one", line, "4"), made, true),
      );
      const to = (amount: string) =>
        Orders.amendedOrder(
          next,
          { header: {}, lines: [{ lineId: line.id, quantity: decimal(amount) }], added: [] },
          "half-from-zero",
        );
      expect(refusalOf(to("3"))).toBe("purchasing.already-received");
      const amended = Orders.amended(
        next,
        yield* Effect.fromResult(to("4")),
        made,
        Option.some("Fewer"),
      );
      expect(amended.next.amendments).toMatchObject([
        {
          revision: 2,
          changes: [{ field: "quantity", from: Option.some("10 EA"), to: Option.some("4 EA") }],
        },
      ]);
      expect(show(amended.next.totals.total)).toBe("64 AUD");
      expect(Orders.amended(next, next, made, Option.none()).events).toEqual([]);
    }),
  );

  it.effect("cancels what has not arrived, and all of it when nothing has", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const made = yield* stamp;
      const cancel = (from: PurchaseOrder.PurchaseOrder, input: PurchaseOrder.CancelInput) =>
        Orders.cancelled(from, input, made, Option.none(), "half-from-zero");
      const whole = yield* Effect.fromResult(cancel(order, {}));
      expect(whole.next.status).toBe("cancelled");
      const { next } = yield* Effect.fromResult(
        Orders.received(order, arrival("one", line, "4"), made, true),
      );
      const rest = yield* Effect.fromResult(cancel(next, {}));
      expect(rest.next.status).toBe("received");
      expect(yield* lineAt(rest.next, 0)).toMatchObject({ cancelled: decimal("6") });
      expect(refusalOf(cancel(rest.next, {}))).toBe("purchasing.nothing-to-cancel");
      expect(
        refusalOf(cancel(next, { lines: [{ lineId: line.id, quantity: decimal("7") }] })),
      ).toBe("purchasing.already-received");
      expect(
        refusalOf(
          cancel(Orders.settled(order, { sent: Option.none() }), {
            lines: [{ lineId: line.id, quantity: decimal("1") }],
          }),
        ),
      ).toBe("purchasing.not-sent");
    }),
  );

  it.effect("says when a bill is for more than was accepted, and a credit takes it back", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const billOf = (kind: PurchaseOrder.Bill["kind"]) => ({
        kind,
        reference: "bill-1",
        lines: [{ lineId: line.id, quantity: quantity("10"), amount: money("40") }],
        at: DateTime.makeUnsafe(0),
        by: "ana",
      });
      const billed = yield* Effect.fromResult(Orders.billed(order, billOf("bill")));
      expect(typesOf(billed.events)).toEqual(["billed", "over-billed"]);
      expect(Orders.isOverBilled(yield* lineAt(billed.next, 0))).toBe(true);
      const credited = yield* Effect.fromResult(Orders.billed(billed.next, billOf("credit")));
      expect(typesOf(credited.events)).toEqual(["billed"]);
      expect(show((yield* lineAt(credited.next, 0)).billedAmount)).toBe("0 AUD");
    }),
  );
});

describe("what was paid of an order", () => {
  it.effect("goes by the bills that stand, whichever is heard of first", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const { id: lineId } = yield* lineAt(order, 0);
      const { at } = yield* stamp;
      const bill = (
        reference: string,
        amount: string,
        kind: PurchaseOrder.Bill["kind"] = "bill",
      ) => ({
        kind,
        reference,
        at,
        lines: [{ lineId, quantity: quantity("1"), amount: money(amount) }],
      });
      const billed = (before: PurchaseOrder.PurchaseOrder, each: PurchaseOrder.Bill) =>
        Effect.map(Effect.fromResult(Orders.billed(before, each)), ({ next }) => next);

      const early = Orders.paid(order, { reference: "B-1", status: "paid" });
      expect(typesOf(early.events)).toEqual(["payment-recorded"]);
      expect(early.next.paymentStatus).toEqual(Option.none());
      expect(Orders.paid(early.next, { reference: "B-1", status: "paid" })).toEqual({
        next: early.next,
        events: [],
      });
      const one = yield* billed(early.next, bill("B-1", "4"));
      expect(one.paymentStatus).toEqual(Option.some("paid"));
      // Nothing is to be paid of what cost nothing, and a credit note is no bill.
      const free = yield* billed(yield* billed(one, bill("B-0", "0")), bill("CN-1", "2", "credit"));
      expect(free.paymentStatus).toEqual(Option.some("paid"));
      const two = yield* billed(free, bill("B-2", "4"));
      expect(two.paymentStatus).toEqual(Option.some("partially-paid"));
      const back = Orders.paid(two, { reference: "B-1", status: "unpaid" }).next;
      expect(back.paymentStatus).toEqual(Option.some("unpaid"));

      const voided = yield* billed(two, bill("B-2", "4", "credit"));
      expect(voided.paymentStatus).toEqual(Option.some("paid"));
      const neither = yield* billed(voided, bill("B-1", "4", "credit"));
      expect(neither.paymentStatus).toEqual(Option.none());
    }),
  );
});

describe("a return to a supplier", () => {
  /** An order of which ten pieces and two boxes of twelve were accepted, and a return of some. */
  const receivedOrder = Effect.fnUntraced(function* () {
    const order = yield* sentOrder();
    const made = yield* stamp;
    const [pieces, boxes] = [yield* lineAt(order, 0), yield* lineAt(order, 1)];
    const one = yield* Effect.fromResult(
      Orders.received(order, arrival("one", pieces, "10"), made, true),
    );
    const { next } = yield* Effect.fromResult(
      Orders.received(one.next, arrival("two", boxes, "24"), made, true),
    );

    return { order: next, pieces, boxes, made };
  });

  const wanted = (
    last: string,
    { id: lineId }: PurchaseOrder.OrderLine,
    amount: string,
    unit = "EA",
  ): Returns.LineBack => ({
    id: PurchaseReturn.ReturnLineId.make(idOf(last)),
    lineId,
    quantity: quantity(amount, unit),
    reason: "damaged",
  });

  it.effect("lowers what may be billed, and leaves the order received", () =>
    Effect.gen(function* () {
      const { order, pieces, boxes, made } = yield* receivedOrder();
      const { lines, credit } = yield* Effect.fromResult(
        Returns.linesOf(
          order,
          [wanted("3", pieces, "2"), wanted("4", boxes, "1", "DZN"), wanted("5", boxes, "3")],
          "credit",
          "half-from-zero",
        ),
      );
      // Two at 4 AUD, a box at 24, and a quarter of one.
      expect(Array.map(lines, (line) => show(line.credit))).toEqual(["8 AUD", "24 AUD", "6 AUD"]);
      expect(show(credit)).toBe("38 AUD");
      const back = {
        id: PurchaseReturn.PurchaseReturnId.make(idOf("9")),
        resolution: "credit" as const,
        lines,
      };
      const next = yield* Effect.fromResult(Returns.without(order, back, made));
      expect(next.status).toBe("received");
      expect(MatchData.of(next).lines).toMatchObject([
        { received: decimal("10"), returned: decimal("2"), toBill: decimal("8") },
        { received: decimal("2"), returned: decimal("1.25"), toBill: decimal("0.75") },
      ]);
      expect(Returns.without(next, back, made)).toEqual(Result.succeed(next));
      expect(
        refusalOf(
          Returns.without(
            next,
            {
              id: PurchaseReturn.PurchaseReturnId.make(idOf("8")),
              resolution: "credit" as const,
              lines: [...lines, ...lines],
            },
            made,
          ),
        ),
      ).toBe("purchasing.more-than-accepted");
    }),
  );

  it.effect("makes room for what replaces it, and expects no credit for that", () =>
    Effect.gen(function* () {
      const { order, pieces, made } = yield* receivedOrder();
      const { lines, credit } = yield* Effect.fromResult(
        Returns.linesOf(order, [wanted("3", pieces, "2")], "replacement", "half-from-zero"),
      );
      expect(show(credit)).toBe("0 AUD");
      const id = PurchaseReturn.PurchaseReturnId.make(idOf("9"));
      const next = yield* Effect.fromResult(
        Returns.without(order, { id, resolution: "replacement", lines }, made),
      );
      const again = (amount: string) =>
        Orders.received(next, arrival("three", pieces, amount), made, true);
      expect(refusalOf(again("3"))).toBe("purchasing.more-than-ordered");
      const replaced = yield* Effect.fromResult(again("2"));
      expect(MatchData.of(replaced.next).lines[0]).toMatchObject({
        received: decimal("12"),
        toBill: decimal("10"),
      });
    }),
  );

  it.effect("is over-billed until the supplier's credit, and then leaves nothing to bill", () =>
    Effect.gen(function* () {
      const { order, pieces, made } = yield* receivedOrder();
      const billOf = (kind: PurchaseOrder.Bill["kind"], amount: string, net: string) => ({
        kind,
        reference: kind,
        at: made.at,
        lines: [{ lineId: pieces.id, quantity: quantity(amount), amount: money(net) }],
      });
      const billed = yield* Effect.fromResult(Orders.billed(order, billOf("bill", "10", "40")));
      const { lines } = yield* Effect.fromResult(
        Returns.linesOf(order, [wanted("3", pieces, "10")], "credit", "half-from-zero"),
      );
      const id = PurchaseReturn.PurchaseReturnId.make(idOf("9"));
      const back = yield* Effect.fromResult(
        Returns.without(billed.next, { id, resolution: "credit", lines }, made),
      );
      expect(Orders.isOverBilled(yield* lineAt(back, 0))).toBe(true);
      const credited = yield* Effect.fromResult(Orders.billed(back, billOf("credit", "10", "40")));
      const line = yield* lineAt(credited.next, 0);
      expect(Orders.isOverBilled(line)).toBe(false);
      expect(MatchData.outstandingOf(line)).toEqual(decimal("0"));
    }),
  );

  it.effect("takes only goods out of stock, by the piece", () =>
    Effect.gen(function* () {
      const { order, pieces, boxes, made } = yield* receivedOrder();
      const mug = yield* sampleOf(Product.VariantId);
      const mixed = Orders.settled(order, {
        lines: [
          new PurchaseOrder.OrderLine({ ...fieldsOf(pieces), kind: "direct" }),
          new PurchaseOrder.OrderLine({ ...fieldsOf(boxes), variantId: Option.some(mug) }),
        ],
      });
      const parts = yield* Effect.fromResult(
        Returns.linesOf(
          mixed,
          [wanted("3", pieces, "1"), wanted("4", boxes, "1", "DZN")],
          "credit",
          "half-from-zero",
        ),
      );
      const draft = new PurchaseReturn.PurchaseReturn({
        ...fieldsOf(yield* sampleOf(PurchaseReturn.PurchaseReturn)),
        ...parts,
        status: "draft",
      });
      expect(Returns.leavingOf(mixed, draft).lines).toMatchObject([
        { variantId: mug, quantity: quantity("12") },
      ]);
      const { next, events } = Returns.sent(draft, mixed, made);
      expect([next.status, ...typesOf(events)]).toEqual(["sent", "sent"]);
      const given = Returns.givenUp(draft, Option.none(), made);
      expect([given.next.status, ...typesOf(given.events)]).toEqual(["cancelled", "cancelled"]);
      expect(
        refusalOf(
          Returns.linesOf(order, [wanted("3", pieces, "1", "KGM")], "credit", "half-from-zero"),
        ),
      ).toBe("purchasing.unit-mismatch");
    }),
  );

  it.effect("is credited once credit notes have all that went back, each one once", () =>
    Effect.gen(function* () {
      const { order, pieces, made } = yield* receivedOrder();
      const parts = yield* Effect.fromResult(
        Returns.linesOf(order, [wanted("3", pieces, "3")], "credit", "half-from-zero"),
      );
      const sent = new PurchaseReturn.PurchaseReturn({
        ...fieldsOf(yield* sampleOf(PurchaseReturn.PurchaseReturn)),
        ...parts,
        status: "sent",
        credits: Option.none(),
      });
      const noted = (
        self: PurchaseReturn.PurchaseReturn,
        reference: string,
        amount: string,
        kind: PurchaseOrder.Bill["kind"] = "credit",
      ) =>
        Returns.creditSettled(self, order, {
          kind,
          reference,
          at: made.at,
          lines: [{ lineId: pieces.id, quantity: quantity(amount), amount: money("0") }],
        });
      const some = noted(sent, "CR-1", "2");
      expect([some.next.status, ...typesOf(some.events)]).toEqual(["sent", "credited"]);
      expect(noted(some.next, "CR-1", "2")).toEqual({ next: some.next, events: [] });
      const all = noted(some.next, "CR-2", "1");
      expect(all.next.status).toBe("credited");
      const open = noted(all.next, "CR-1", "2", "bill");
      expect([open.next.status, ...typesOf(open.events)]).toEqual(["sent", "credit-voided"]);
      expect(noted(open.next, "CR-1", "2", "bill").events).toEqual([]);
      expect(noted(open.next, "CR-2", "1", "bill").next.credits).toEqual(Option.none());
    }),
  );
});

describe("what is not billed", () => {
  it.effect("is what was accepted, with its share of the freight", () =>
    Effect.gen(function* () {
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const made = yield* stamp;
      const { next } = yield* Effect.fromResult(
        Orders.received(
          Orders.settled(order, {
            lines: [
              new PurchaseOrder.OrderLine({
                ...fieldsOf(line),
                freight: Option.some(money("10")),
              }),
            ],
          }),
          arrival("one", line, "4"),
          made,
          true,
        ),
      );
      const [open] = MatchData.unbilledOf(next, "half-from-zero").lines;
      // Four of ten at 4 AUD, and four tenths of the freight.
      expect(open).toMatchObject({ quantity: quantity("4"), amount: money("20") });
      const billed = yield* Effect.fromResult(
        Orders.billed(next, {
          kind: "bill",
          reference: "bill-1",
          lines: [{ lineId: line.id, quantity: quantity("5"), amount: money("25") }],
          ...made,
        }),
      );
      expect(MatchData.unbilledOf(billed.next, "half-from-zero")).toMatchObject({
        lines: [],
        total: money("0"),
      });
      expect(MatchData.of(billed.next)).toMatchObject({
        isOverBilled: true,
        lines: [{ received: decimal("4"), billed: decimal("5"), toBill: decimal("0") }],
      });
    }),
  );
});

describe("a requisition", () => {
  it.effect("is estimated from the lines that have a price, each rounded", () =>
    Effect.gen(function* () {
      const line = yield* sampleOf(PurchaseRequisition.RequisitionLine);
      const requisition = yield* sampleOf(PurchaseRequisition.PurchaseRequisition);
      const priced = {
        ...line,
        variantId: Option.none(),
        quantity: quantity("3"),
        estimatedPrice: Option.some(money("0.335")),
      };
      const lines = [priced, priced, { ...line, estimatedPrice: Option.none() }];
      expect(show(Requisitions.estimateOf({ currency: AUD, lines }, "half-from-zero"))).toBe(
        "2.02 AUD",
      );
      expect(Requisitions.wantedOf(requisition, priced)).toMatchObject({
        description: line.description,
        fallbackPrice: money("0.335"),
        requisition: { requisitionId: requisition.id, lineId: line.id },
      });
    }),
  );
});

describe("an approval", () => {
  it.effect("moves an order that waits for it, and no other", () =>
    Effect.gen(function* () {
      const company = yield* sampleOf(Company.Company);
      const proposal = yield* sampleOf(PurchaseOrder.Proposal);
      const made = yield* stamp;
      const order = yield* sentOrder();
      const waiting = Orders.settled(order, {
        sent: Option.none(),
        submission: Option.some({ ...made, requestId: proposal.requestId }),
      });
      const settle = (outcome: Approving.Verdict["outcome"], of = waiting) => {
        const { requestId } = proposal;
        const { next, events } = Approving.settleOrder(of, { requestId, outcome }, made, company);
        return [next.status, ...typesOf(events)];
      };
      expect(settle("approved")).toEqual(["approved", "approved"]);
      expect(settle("rejected")).toEqual(["draft", "rejected"]);
      expect(settle("withdrawn")).toEqual(["draft", "updated"]);
      expect(settle("approved", order)).toEqual(["sent"]);
    }),
  );

  it.effect("rejects an amendment that leaves less than has arrived since", () =>
    Effect.gen(function* () {
      const company = yield* sampleOf(Company.Company);
      const sample = yield* sampleOf(PurchaseOrder.Proposal);
      const made = yield* stamp;
      const order = yield* sentOrder();
      const line = yield* lineAt(order, 0);
      const waiting = Orders.settled(order, {
        proposal: Option.some({
          ...sample,
          header: {},
          lines: [{ lineId: line.id, quantity: decimal("3") }],
          added: [],
        }),
      });
      const settle = (of: PurchaseOrder.PurchaseOrder, outcome: Approving.Verdict["outcome"]) =>
        Approving.settleOrder(of, { requestId: sample.requestId, outcome }, made, company);
      const applied = settle(waiting, "approved");
      expect(typesOf(applied.events)).toEqual(["amended"]);
      expect((yield* lineAt(applied.next, 0)).quantity).toEqual(quantity("3"));
      const { next } = yield* Effect.fromResult(
        Orders.received(waiting, arrival("one", line, "4"), made, true),
      );
      const refused = settle(next, "approved");
      expect(typesOf(refused.events)).toEqual(["rejected"]);
      expect(refused.next.proposal).toEqual(Option.none());
      expect(typesOf(settle(waiting, "withdrawn").events)).toEqual(["updated"]);
    }),
  );

  it.effect("moves a requisition, which is sourced once all of it is on orders", () =>
    Effect.gen(function* () {
      const sample = yield* sampleOf(PurchaseRequisition.PurchaseRequisition);
      const line = yield* sampleOf(PurchaseRequisition.RequisitionLine);
      const { requestId } = yield* sampleOf(Document.Submission);
      const { id: orderId } = yield* sampleOf(PurchaseOrder.PurchaseOrder);
      const made = yield* stamp;
      const waiting = Requisitions.settledRequisition(sample, {
        lines: [{ ...line, orderId: Option.none(), rfqId: Option.none() }],
        submission: Option.some({ ...made, requestId }),
        approved: Option.none(),
        rejected: Option.none(),
        closed: Option.none(),
      });
      const settle = (outcome: Approving.Verdict["outcome"]) =>
        Approving.settleRequisition(waiting, { requestId, outcome }, made);
      expect(settle("rejected").next.status).toBe("rejected");
      expect(settle("withdrawn").next.status).toBe("draft");
      const { next } = settle("approved");
      expect(next.status).toBe("approved");
      expect(Approving.settleRequisition(next, { requestId, outcome: "rejected" }, made)).toEqual({
        next,
        events: [],
      });
      expect(yield* Requisitions.looseLines(next)).toHaveLength(1);
      const sourced = Requisitions.linked(next, [{ requisitionId: next.id, lineId: line.id }], {
        orderId: Option.some(orderId),
      });
      expect(typesOf(sourced.events)).toEqual(["sourced"]);
      expect(yield* Effect.flip(Requisitions.looseLines(sourced.next))).toMatchObject({
        code: "purchasing.already-sourced",
      });
    }),
  );
});

describe("a request for quotation", () => {
  const supplier = (last: string) => Party.PartyId.make(idOf(last));
  const quoteId = (last: string) => RequestForQuotation.SupplierQuoteId.make(idOf(last));

  /** Two suppliers' quotes for ten of a line, and one in US dollars that has expired. */
  const quoted = Effect.fnUntraced(function* () {
    const request = yield* sampleOf(RequestForQuotation.RequestForQuotation);
    const line = {
      ...(yield* sampleOf(RequestForQuotation.RfqLine)),
      quantity: quantity("10"),
      award: Option.none(),
    };
    const quote = {
      ...(yield* sampleOf(RequestForQuotation.SupplierQuote)),
      lineId: line.id,
      minimumQuantity: Option.none(),
      leadTimeDays: Option.none(),
      freight: Option.none(),
      validUntil: Option.none(),
    };

    return {
      line,
      request: new RequestForQuotation.RequestForQuotation({
        ...fieldsOf(request),
        currency: AUD,
        lines: [line],
        supplierIds: [supplier("1"), supplier("2"), supplier("3")],
        quotes: [
          // 4.50 each once it is brought here.
          {
            ...quote,
            id: quoteId("1"),
            supplierId: supplier("1"),
            unitPrice: money("4"),
            freight: Option.some(money("5")),
          },
          { ...quote, id: quoteId("2"), supplierId: supplier("2"), unitPrice: money("4.25") },
          {
            ...quote,
            id: quoteId("3"),
            supplierId: supplier("3"),
            unitPrice: money("1", usd),
            validUntil: Option.some(day("2026-01-01")),
          },
        ],
      }),
    };
  });
  const rate = (from: Currency.CurrencyCode, of: string) =>
    new ExchangeRate.ExchangeRate({
      from,
      to: AUD,
      rate: new Rate.Rate({ value: decimal(of) }),
      on: day("2026-02-01"),
      source: "test",
    });

  it.effect("ranks the landed price in one currency, and what holds no more last", () =>
    Effect.gen(function* () {
      const { request, line } = yield* quoted();
      const ranked = yield* Effect.fromResult(
        Quoting.ranked(request, line, {
          on: day("2026-02-01"),
          rates: [rate(AUD, "1"), rate(usd, "1.5")],
          suppliers: [],
        }),
      );
      expect(
        Array.map(ranked, (each) => [
          each.quoteId.slice(-1),
          show(each.landedPrice),
          each.isExpired,
        ]),
      ).toEqual([
        ["2", "4.25 AUD", false],
        ["1", "4.5 AUD", false],
        ["3", "1.5 AUD", true],
      ]);
    }),
  );

  it.effect("replaces what a supplier quoted before, until a quote has won", () =>
    Effect.gen(function* () {
      const { request, line } = yield* quoted();
      const asked = new RequestForQuotation.RequestForQuotation(request);
      const [first] = asked.quotes;
      const old = yield* Effect.fromNullishOr(first);
      const again = { ...old, id: quoteId("4"), unitPrice: money("3") };
      const { next, events } = yield* Effect.fromResult(Quoting.quoted(asked, [again]));
      expect(Array.map(next.quotes, ({ id }) => id.slice(-1))).toEqual(["2", "3", "4"]);
      expect(typesOf(events)).toEqual(["quoted"]);
      expect(refusalOf(Quoting.quoted(asked, [{ ...again, supplierId: supplier("9") }]))).toBe(
        "purchasing.not-invited",
      );
      const { award: _, ...rest } = line;
      const { orderId } = yield* sampleOf(RequestForQuotation.Award);
      const won = Quoting.changedRequest(
        asked,
        {
          lines: [
            {
              ...rest,
              award: Option.some({ quoteId: old.id, supplierId: old.supplierId, orderId }),
            },
          ],
        },
        RequestForQuotationEvent.Updated,
      );
      expect(refusalOf(Quoting.quoted(won.next, [again]))).toBe("purchasing.already-awarded");
      const winners = (id: string) =>
        Quoting.winnersOf(
          won.next,
          { lines: [{ lineId: line.id, quoteId: quoteId(id) }] },
          day("2026-02-01"),
        );
      expect(refusalOf(winners("2"))).toBe("purchasing.already-awarded");
      expect(yield* Effect.fromResult(winners("1"))).toEqual([]);
    }),
  );

  it.effect("has one winner for each line, whose quote holds", () =>
    Effect.gen(function* () {
      const { request, line } = yield* quoted();
      const on = day("2026-02-01");
      const pick = (last: string) => ({ lineId: line.id, quoteId: quoteId(last) });
      const winners = (...lines: ReadonlyArray<ReturnType<typeof pick>>) =>
        Quoting.winnersOf(request, { lines }, on);
      expect(refusalOf(winners(pick("1"), pick("2")))).toBe("ValidationError");
      expect(refusalOf(winners(pick("3")))).toBe("purchasing.quote-expired");
      expect(refusalOf(winners(pick("9")))).toBe("NotFound");
      const won = yield* Effect.fromResult(winners(pick("2")));
      expect(Quoting.byOrder(won)).toHaveLength(1);
      expect(Array.map(won, (each) => Quoting.wantedOfQuote(each, Option.none()))).toMatchObject([
        { quantity: quantity("10"), unitPrice: money("4.25") },
      ]);
    }),
  );

  it.effect(
    "is won by the sooner of two that cost the same, then whom the company asks first",
    () =>
      Effect.gen(function* () {
        const { request, line } = yield* quoted();
        const quote = yield* Effect.fromNullishOr(request.quotes[1]);
        const from = (last: string, days: Option.Option<number>) => ({
          ...quote,
          id: quoteId(last),
          supplierId: supplier(last),
          leadTimeDays: days,
        });
        const quotes = [
          from("1", Option.none()),
          from("2", Option.some(5)),
          from("3", Option.some(5)),
          from("4", Option.some(9)),
        ];
        const ranked = yield* Effect.fromResult(
          Quoting.ranked(
            new RequestForQuotation.RequestForQuotation({ ...fieldsOf(request), quotes }),
            line,
            {
              on: day("2026-02-01"),
              rates: [rate(AUD, "1")],
              suppliers: [supplier("3"), supplier("2")],
            },
          ),
        );
        expect(Array.map(ranked, (each) => each.quoteId.slice(-1))).toEqual(["3", "2", "4", "1"]);
      }),
  );

  it.effect("goes on one order for each supplier, currency and place, at least their minimum", () =>
    Effect.gen(function* () {
      const { request, line } = yield* quoted();
      const quote = yield* Effect.fromNullishOr(request.quotes[1]);
      const { variantId: _, ...described } = line;
      const wonBy = (last: string, more: Partial<RequestForQuotation.SupplierQuote> = {}) => ({
        line: { ...described, variantId: Option.none() },
        quote: { ...quote, supplierId: supplier(last), ...more },
      });
      const least = wonBy("1", {
        minimumQuantity: Option.some(decimal("24")),
        freight: Option.some(money("5")),
        note: Option.some("Pallets only"),
      });
      const orders = Quoting.byOrder([
        wonBy("1"),
        wonBy("2"),
        least,
        wonBy("1", { unitPrice: money("1", usd) }),
      ]);
      expect(Array.map(orders, (each) => each.length)).toEqual([2, 1, 1]);
      expect(Quoting.wantedOfQuote(least, Option.some(day("2026-03-01")))).toMatchObject({
        description: line.description,
        quantity: quantity("24"),
        freight: money("5"),
        note: "Pallets only",
        expectedOn: "2026-03-01",
      });
    }),
  );
});
