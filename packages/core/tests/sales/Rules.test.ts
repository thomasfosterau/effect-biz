/** What the commands on quotations, orders and returns decide, whoever stores them. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import type * as Audit from "../../src/Audit.ts";
import * as Decimal from "../../src/Decimal.ts";
import * as ExchangeRate from "../../src/ExchangeRate.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import type { Decided } from "../../src/internal/service.ts";
import * as Product from "../../src/catalogue/Product.ts";
import type * as Money from "../../src/Money.ts";
import * as DiscountRule from "../../src/catalogue/DiscountRule.ts";
import * as Rate from "../../src/Rate.ts";
import * as Amounts from "../../src/sales/internal/amounts.ts";
import * as Billing from "../../src/sales/internal/billing.ts";
import * as Documents from "../../src/sales/internal/documents.ts";
import * as Drafting from "../../src/sales/internal/drafting.ts";
import * as Invoices from "../../src/sales/internal/invoicing.ts";
import * as Orders from "../../src/sales/internal/orders.ts";
import * as Returns from "../../src/sales/internal/returns.ts";
import * as Line from "../../src/sales/Line.ts";
import * as SalesOrder from "../../src/sales/SalesOrder.ts";
import * as SalesReturn from "../../src/sales/SalesReturn.ts";
import { AUD, day, decimal, money, percent, quantity, show } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-0000000000${last}`;
const chairs = Line.LineId.make(idOf("11"));
const desks = Line.LineId.make(idOf("12"));
const fitting = Line.LineId.make(idOf("13"));
const variant = Product.VariantId.make(idOf("21"));
const stamp: Audit.Stamp = { at: DateTime.makeUnsafe("2026-03-02T09:00:00Z"), by: "ana" };
const none = Option.none();
const mode = "half-even";

/** What a result refused, by its rule or tag. */
const refusal = <A, E extends { readonly _tag: string }>(result: Result.Result<A, E>) =>
  Result.match(result, {
    onSuccess: () => "allowed",
    onFailure: (error) => ("code" in error ? String(error.code) : error._tag),
  });

const eventsOf = ({ events }: Decided<unknown>) =>
  Array.map(events, (event) => event({ kind: "SalesOrder", id: "1", version: 1 }).type);

const amounts = (charges: ReadonlyArray<SalesOrder.Charge>) =>
  Array.map(charges, (charge) => [BigDecimal.format(charge.quantity), show(charge.amount)]);

const lineFor = (
  id: Line.LineId,
  each: string,
  total: string,
  unitPrice: string,
  more: Partial<Line.Line> = {},
): Line.Line =>
  new Line.Line({
    id,
    kind: "goods",
    variantId: Option.some(variant),
    productId: none,
    sku: none,
    description: "Chair",
    note: none,
    selections: [],
    quantity: quantity(each),
    requestedOn: none,
    unitPrice: money(unitPrice),
    gross: money(total),
    discounts: [],
    orderDiscount: money("0"),
    total: money(total),
    tax: none,
    taxCategory: none,
    listTotal: Option.some(money(total)),
    manualPrice: none,
    approval: "not-needed",
    isFixed: false,
    steps: [],
    ...more,
  });

const partOf = (amount: string): SalesOrder.Part => ({
  variantId: Option.some(variant),
  productId: none,
  quantity: quantity(amount),
  reserved: Decimal.zero,
  picked: Decimal.zero,
  shipped: Decimal.zero,
  delivered: Decimal.zero,
});

const orderLine = (line: Line.Line, parts = [partOf(BigDecimal.format(line.quantity.amount))]) =>
  new SalesOrder.OrderLine({ ...fieldsOf(line), ...Orders.untouched, parts });

const totals = (lines: Parameters<typeof Amounts.totalsOf>[0]) =>
  Amounts.totalsOf(lines, {
    currency: AUD,
    isTaxInclusive: false,
    exchangeRate: new ExchangeRate.ExchangeRate({
      from: AUD,
      to: AUD,
      rate: new Rate.Rate({ value: Decimal.one }),
      on: day("2026-03-02"),
      source: "manual",
    }),
    mode,
  });

const standard = [
  orderLine(lineFor(chairs, "4", "400", "100")),
  orderLine(lineFor(desks, "2", "500", "250")),
];

/** A draft of an order for four chairs and two desks, invoiced as they ship. */
const draftOf = (changes: Partial<SalesOrder.SalesOrder> = {}) =>
  Effect.map(sampleOf(SalesOrder.SalesOrder), (sample) => {
    const lines = changes.lines ?? standard;
    return Orders.settled(sample, {
      currency: AUD,
      isTaxInclusive: false,
      customerReference: none,
      requestedOn: none,
      warehouseId: none,
      shippingMethod: none,
      shouldShipComplete: false,
      confirmed: none,
      cancelled: none,
      closed: none,
      isReleased: false,
      holds: [],
      amendments: [],
      invoicing: "on-shipment",
      milestones: [],
      invoiceRequests: [],
      credits: [],
      lines,
      totals: totals(lines),
      ...changes,
    });
  });

const confirmedOf = (changes: Partial<SalesOrder.SalesOrder> = {}) =>
  draftOf({ confirmed: Option.some({ ...stamp, reason: none }), isReleased: true, ...changes });

const holdOf = (last: string, kind: SalesOrder.HoldKind): SalesOrder.Hold => ({
  id: SalesOrder.HoldId.make(idOf(last)),
  kind,
  reason: none,
  placed: stamp,
  released: none,
});

const move = (
  kind: SalesOrder.Movement["kind"],
  amount: string,
  lineId = chairs,
): SalesOrder.Movement => ({ kind, lineId, quantity: decimal(amount) });

const movedOf = (order: SalesOrder.SalesOrder, ...movements: ReadonlyArray<SalesOrder.Movement>) =>
  Effect.fromResult(Orders.progressed(order, movements));

describe("an order's holds", () => {
  it.effect("keep the business from hearing of it until all are released", () =>
    Effect.gen(function* () {
      const [credit, pricing] = [holdOf("31", "credit"), holdOf("32", "pricing")];
      const low = orderLine(lineFor(chairs, "4", "4", "1", { approval: "needed" }));
      const draft = yield* draftOf({ lines: [low, ...standard.slice(1)] });
      const held = yield* Effect.fromResult(Orders.confirm(draft, stamp, [credit, pricing]));
      const half = yield* Effect.fromResult(Orders.release(held.next, credit.id, stamp));
      const free = yield* Effect.fromResult(Orders.release(half.next, pricing.id, stamp));
      const again = Orders.hold(free.next, [holdOf("33", "manual")]);
      const last = yield* Effect.fromResult(
        Orders.release(again.next, holdOf("33", "manual").id, stamp),
      );
      expect(
        Array.map([held, half, free, again, last], (decided) => [
          decided.next.status,
          ...eventsOf(decided),
        ]),
      ).toEqual([
        ["on-hold", "sales.order.held"],
        ["on-hold"],
        ["confirmed", "sales.order.confirmed"],
        ["on-hold", "sales.order.held"],
        ["confirmed", "sales.order.released"],
      ]);
      expect([half.next.lines[0]?.approval, free.next.lines[0]?.approval]).toEqual([
        "needed",
        "given",
      ]);
      expect(refusal(Orders.release(free.next, pricing.id, stamp))).toBe("NotFound");
    }),
  );

  it.effect("are not needed to refuse an order that says too little", () =>
    Effect.gen(function* () {
      const [empty, unplanned, dropped] = yield* Effect.all(
        [
          draftOf({ lines: [] }),
          draftOf({ invoicing: "milestone" }),
          draftOf({ lines: [orderLine(lineFor(chairs, "1", "5", "5", { kind: "dropship" }))] }),
        ],
        { concurrency: 1 },
      );
      expect(refusal(Orders.confirm(empty, stamp, []))).toBe("sales.no-lines");
      expect(refusal(Orders.confirm(unplanned, stamp, []))).toBe("sales.no-milestones");
      const asked = yield* Effect.fromResult(Orders.confirm(dropped, stamp, []));
      expect(eventsOf(asked)).toEqual(["sales.order.confirmed", "sales.order.dropship-requested"]);
    }),
  );
});

describe("an order that another system had", () => {
  const carried: Orders.Carried = {
    id: SalesOrder.InvoiceRequestId.make(idOf("41")),
    requested: stamp,
    agreedAt: DateTime.makeUnsafe("2026-01-05T00:00:00Z"),
    mode,
  };
  const done = (fulfilled: string, invoiced: string) => ({
    fulfilled: decimal(fulfilled),
    invoiced: decimal(invoiced),
  });

  it.effect("is confirmed with what was done of it, and only the rest to do", () =>
    Effect.gen(function* () {
      const low = orderLine(lineFor(chairs, "4", "400", "100", { approval: "needed" }));
      const draft = yield* draftOf({ lines: [low, ...standard.slice(1)] });
      const { next, events } = yield* Effect.fromResult(
        Orders.carriedOver(draft, [done("3", "1"), done("0", "0")], carried),
      );
      expect(events).toHaveLength(1);
      expect(next).toMatchObject({
        status: "in-fulfilment",
        isReleased: true,
        confirmed: Option.some({ at: carried.agreedAt }),
      });
      expect(next.lines).toMatchObject([
        {
          approval: "given",
          isFixed: true,
          parts: [{ shipped: decimal("3"), carriedOver: decimal("3") }],
        },
        { parts: [{ shipped: decimal("0") }] },
      ]);
      expect(Array.map(next.invoiceRequests, ({ charges }) => amounts(charges))).toEqual([
        [["1", "100 AUD"]],
      ]);
      const untouched = yield* Effect.fromResult(
        Orders.carriedOver(draft, [done("0", "0"), done("0", "0")], carried),
      );
      expect(untouched.next).toMatchObject({ status: "confirmed", invoiceRequests: [] });
    }),
  );

  it.effect("can't be invoiced by milestones", () =>
    Effect.gen(function* () {
      const draft = yield* draftOf({ invoicing: "milestone" });
      expect(refusal(Orders.carriedOver(draft, [], carried))).toBe("sales.milestones-not-carried");
    }),
  );
});

describe("the fulfilment of an order", () => {
  it.effect("moves what was reserved on, and says when the last of it left", () =>
    Effect.gen(function* () {
      const order = yield* confirmedOf({ lines: standard.slice(0, 1) });
      const partly = yield* movedOf(
        order,
        move("reserved", "4"),
        move("released", "1"),
        move("picked", "1"),
        move("shipped", "2"),
      );
      const all = yield* movedOf(partly.next, move("delivered", "4"));
      const part = (decided: Decided<SalesOrder.SalesOrder>) =>
        Array.flatMap(decided.next.lines, ({ parts }) =>
          Array.flatMap(parts, ({ reserved, picked, shipped, delivered }) =>
            Array.map([reserved, picked, shipped, delivered], BigDecimal.format),
          ),
        );
      expect([partly.next.status, ...part(partly)]).toEqual(["in-fulfilment", "1", "2", "2", "0"]);
      expect([all.next.status, ...part(all)]).toEqual(["fulfilled", "0", "4", "4", "4"]);
      expect(eventsOf(all)).toEqual(["sales.order.progressed", "sales.order.fulfilled"]);
    }),
  );

  it.effect("refuses what the order does not have", () =>
    Effect.gen(function* () {
      const order = yield* confirmedOf({
        lines: [orderLine(lineFor(chairs, "4", "400", "100"), [partOf("4"), partOf("8")])],
      });
      const refusals = [
        move("shipped", "5"),
        move("reserved", "5"),
        move("shipped", "1", desks),
        // Which of the kit's components it is.
        move("shipped", "1"),
      ].map((movement, index) =>
        refusal(
          Orders.progressed(order, [index < 2 ? { ...movement, variantId: variant } : movement]),
        ),
      );
      expect(refusals).toEqual([
        "sales.more-than-ordered",
        "sales.more-than-ordered",
        "NotFound",
        "ValidationError",
      ]);
    }),
  );

  it("is only said of a service", () => {
    const [chair] = standard;
    const service = orderLine(lineFor(fitting, "2", "190", "95", { kind: "service" }));
    expect(
      Array.map(Array.getSomes([Option.fromUndefinedOr(chair), Option.some(service)]), (line) =>
        refusal(Orders.serviceMovement(line, Decimal.one)),
      ),
    ).toEqual(["ValidationError", "allowed"]);
  });
});

describe("an amendment", () => {
  const because = { made: stamp, reason: Option.some("They asked") };

  it.effect("records what changed, and nothing when nothing did", () =>
    Effect.gen(function* () {
      const order = yield* confirmedOf();
      const more = lineFor(chairs, "6", "540", "90", { note: Option.some("Blue") });
      const lines = [
        ...Orders.merged(order.lines, [more]),
        ...order.lines.slice(1),
        orderLine(lineFor(fitting, "1", "95", "95", { kind: "service", description: "Fitting" })),
      ];
      const amended = Orders.amended(
        order,
        { lines, customerReference: Option.some("PO-1") },
        because,
      );
      expect(eventsOf(amended)).toEqual(["sales.order.amended"]);
      expect(
        Array.flatMap(amended.next.amendments, ({ revision, changes }) =>
          Array.map(changes, ({ field, from, to }) =>
            [
              revision,
              field,
              ...Array.map(
                [from, to],
                Option.getOrElse(() => "-"),
              ),
            ].join(" "),
          ),
        ),
      ).toEqual([
        "2 customerReference - PO-1",
        "2 quantity 4 EA 6 EA",
        "2 unitPrice 100 90",
        "2 note - Blue",
        "2 line - 1 EA Fitting",
      ]);
      // Its parts are for as many as there are now.
      expect(amended.next.lines[0]?.parts.map((part) => show(part.quantity))).toEqual(["6 EA"]);
      expect(Orders.amended(order, {}, because).events).toEqual([]);

      const waiting = yield* confirmedOf({ isReleased: false, holds: [holdOf("31", "credit")] });
      const changed = Orders.amended(waiting, { shouldShipComplete: true }, because);
      expect(eventsOf(changed)).toEqual(["sales.order.updated"]);
      const priced = { ...because, holds: [holdOf("32", "pricing")] };
      expect(eventsOf(Orders.amended(order, { shouldShipComplete: true }, priced))).toEqual([
        "sales.order.amended",
        "sales.order.held",
      ]);
    }),
  );

  it.effect("leaves no less of a line than was shipped or invoiced", () =>
    Effect.gen(function* () {
      const order = yield* confirmedOf();
      const { next: shipped } = yield* movedOf(order, move("shipped", "3"));
      const { next: invoiced } = Billing.requested(
        shipped,
        Invoices.invoiceable(shipped, mode),
        SalesOrder.InvoiceRequestId.make(idOf("41")),
        stamp,
      );
      const checked = (each: SalesOrder.SalesOrder, amount: string, total: string) =>
        refusal(
          Orders.checkFloors(
            each,
            Orders.merged(each.lines, [lineFor(chairs, amount, total, "100")]),
          ),
        );
      expect([
        checked(shipped, "2", "200"),
        checked(shipped, "3", "10"),
        checked(invoiced, "3", "10"),
        checked(invoiced, "3", "300"),
      ]).toEqual(["sales.already-fulfilled", "allowed", "sales.credit-first", "allowed"]);
      expect([
        Orders.isInvoiced(shipped, chairs),
        Orders.isInvoiced(invoiced, chairs),
        Orders.isInvoiced(invoiced, desks),
      ]).toEqual([false, true, false]);
    }),
  );

  it.effect("cancels what was not begun, at the prices agreed on", () =>
    Effect.gen(function* () {
      const order = yield* confirmedOf();
      const cancelling = (each: SalesOrder.SalesOrder) =>
        Effect.map(Effect.fromResult(Orders.cancellable(each, none)), (quantities) => {
          const reduced = Orders.reduced(each, quantities, mode);
          const lines = Orders.merged(each.lines, reduced, true);
          return Orders.cancelled(each, { lines, totals: totals(lines) }, stamp, none);
        });
      const all = yield* cancelling(order);
      expect([all.next.status, ...eventsOf(all)]).toEqual(["cancelled", "sales.order.cancelled"]);

      const { next: begun } = yield* movedOf(order, move("shipped", "3"));
      const rest = yield* cancelling(begun);
      expect([rest.next.status, show(rest.next.totals.total)]).toEqual(["fulfilled", "300 AUD"]);
      expect(rest.next.lines.map(({ cancelled }) => BigDecimal.format(cancelled))).toEqual([
        "1",
        "2",
      ]);
      const some = (lineId: Line.LineId, amount: string) =>
        refusal(Orders.cancellable(order, Option.some([{ lineId, quantity: decimal(amount) }])));
      expect([some(chairs, "1"), some(chairs, "5"), some(fitting, "1")]).toEqual([
        "allowed",
        "sales.nothing-to-cancel",
        "NotFound",
      ]);
      expect(refusal(Orders.cancellable(rest.next, none))).toBe("sales.nothing-to-cancel");
    }),
  );
});

describe("what of an order is invoiced", () => {
  const first = SalesOrder.InvoiceRequestId.make(idOf("41"));

  it.effect("follows the policy of the order", () =>
    Effect.gen(function* () {
      const reached = (invoicing: SalesOrder.InvoicingPolicy) =>
        Effect.gen(function* () {
          const milestone = (last: string, weight: string, isDone: boolean) => ({
            id: SalesOrder.MilestoneId.make(idOf(last)),
            name: "Deposit",
            weight: decimal(weight),
            dueOn: none,
            completed: isDone ? Option.some(stamp) : none,
          });
          const order = yield* confirmedOf({
            invoicing,
            milestones: [milestone("51", "40", true), milestone("52", "60", false)],
          });
          const { next } = yield* movedOf(order, move("shipped", "2"), move("delivered", "1"));

          return amounts(Invoices.invoiceable(next, mode));
        });
      const policies = ["on-order", "on-shipment", "on-delivery", "milestone"] as const;
      expect(yield* Effect.forEach(policies, reached, { concurrency: 1 })).toEqual([
        [
          ["4", "400 AUD"],
          ["2", "500 AUD"],
        ],
        [["2", "200 AUD"]],
        [["1", "100 AUD"]],
        [
          ["0", "160 AUD"],
          ["0", "200 AUD"],
        ],
      ]);
    }),
  );

  it.effect("is asked for, answered and credited once", () =>
    Effect.gen(function* () {
      const order = yield* confirmedOf();
      const { next: shipped } = yield* movedOf(order, move("shipped", "4"));
      const wanted = (amount: string) =>
        Billing.chargesFor(
          shipped,
          Option.some([{ lineId: chairs, quantity: decimal(amount) }]),
          mode,
        );
      expect(refusal(wanted("5"))).toBe("sales.not-invoiceable");
      expect(Result.map(wanted("0"), amounts)).toEqual(Result.succeed([]));
      const charges = yield* Effect.fromResult(wanted("3"));
      const every = yield* Effect.fromResult(Billing.chargesFor(shipped, none, mode));
      expect([show(Billing.chargedTotal(order, charges)), amounts(every)]).toEqual([
        "300 AUD",
        [["4", "400 AUD"]],
      ]);

      const asked = Billing.requested(shipped, charges, first, stamp);
      expect(eventsOf(asked)).toEqual(["sales.order.invoice-requested"]);
      expect(show(Invoices.uninvoicedOf(asked.next, mode))).toBe("600 AUD");
      const withdrawn = yield* Effect.fromResult(Billing.answered(asked.next, first, none));
      expect(eventsOf(withdrawn)).toEqual(["sales.order.invoice-withdrawn"]);
      expect(amounts(Invoices.invoiceable(withdrawn.next, mode))).toEqual([["4", "400 AUD"]]);
      const invoiced = yield* Effect.fromResult(
        Billing.answered(asked.next, first, Option.some("INV-1")),
      );
      expect(eventsOf(invoiced)).toEqual(["sales.order.invoiced"]);
      const twice = yield* Effect.fromResult(
        Billing.answered(invoiced.next, first, Option.some("INV-1")),
      );
      expect(twice.events).toEqual([]);
      expect([
        refusal(Billing.answered(invoiced.next, first, none)),
        refusal(Billing.answered(withdrawn.next, first, Option.some("INV-1"))),
        refusal(Billing.answered(order, first, none)),
      ]).toEqual(["InvalidTransition", "InvalidTransition", "NotFound"]);

      const credit = (amount: string, total: string): SalesOrder.Credit => ({
        reference: "CN-1",
        at: stamp.at,
        charges: [{ lineId: chairs, quantity: decimal(amount), amount: money(total) }],
      });
      expect([
        refusal(Billing.credited(invoiced.next, credit("4", "10"))),
        refusal(Billing.credited(invoiced.next, credit("1", "400"))),
      ]).toEqual(["sales.credit-too-large", "sales.credit-too-large"]);
      const credited = yield* Effect.fromResult(
        Billing.credited(invoiced.next, credit("1", "100")),
      );
      expect(eventsOf(credited)).toEqual(["sales.order.credited"]);
      const again = yield* Effect.fromResult(Billing.credited(credited.next, credit("1", "100")));
      expect(again.events).toEqual([]);
    }),
  );
});

describe("a return", () => {
  const returnLine = (
    last: string,
    lineId: Line.LineId,
    amount: string,
    disposition: SalesReturn.Disposition = "restock",
  ): SalesReturn.ReturnLine => ({
    id: SalesReturn.ReturnLineId.make(idOf(last)),
    lineId,
    variantId: none,
    description: "Chair",
    quantity: quantity(amount),
    received: Decimal.zero,
    reason: "damaged",
    disposition,
    note: none,
  });
  const returnOf = (lines: ReadonlyArray<SalesReturn.ReturnLine>) =>
    Effect.map(
      sampleOf(SalesReturn.SalesReturn),
      (sample) => new SalesReturn.SalesReturn({ ...fieldsOf(sample), status: "approved", lines }),
    );
  const shippedAndInvoiced = Effect.fnUntraced(function* () {
    const order = yield* confirmedOf();
    const { next } = yield* movedOf(order, move("shipped", "4"), move("shipped", "2", desks));

    const request = SalesOrder.InvoiceRequestId.make(idOf("41"));
    return Billing.requested(next, Invoices.invoiceable(next, mode), request, stamp).next;
  });
  const back = (last: string, amount: string, disposition?: SalesReturn.Disposition) => ({
    id: SalesReturn.ReturnLineId.make(idOf(last)),
    quantity: decimal(amount),
    ...(disposition !== undefined && { disposition }),
  });
  const extents = ({ lines }: SalesOrder.SalesOrder) =>
    lines.map(({ returning, returned, exchanged }) =>
      [returning, returned, exchanged].map((amount) => BigDecimal.format(amount)).join(" "),
    );

  it.effect("credits what came back, less the fee for what is restocked", () =>
    Effect.gen(function* () {
      const shipped = yield* shippedAndInvoiced();
      const lines = [returnLine("61", chairs, "3"), returnLine("62", desks, "1", "replace")];
      const order = yield* Effect.fromResult(Returns.expected(shipped, lines));
      const stored = yield* returnOf(lines);
      expect(extents(order)).toEqual(["3 0 0", "1 0 0"]);
      expect(show(Returns.valueOf(order, lines, mode))).toBe("550 AUD");

      const { order: partly, returned: some } = yield* Effect.fromResult(
        Returns.received(order, stored, { lines: [back("61", "2")] }),
      );
      expect([some.next.status, ...extents(partly.next)]).toEqual(["approved", "1 2 0", "1 0 0"]);
      const { order: done, returned: all } = yield* Effect.fromResult(
        Returns.received(partly.next, some.next, { lines: [back("62", "1")], isLast: true }),
      );
      expect([all.next.status, ...extents(done.next), ...eventsOf(all)]).toEqual([
        "received",
        "0 2 0",
        "0 1 1",
        "sales.return.received",
      ]);

      const credit = (fee: Option.Option<ReturnType<typeof percent>>) =>
        Option.map(Returns.creditOf(done.next, all.next, fee, mode), (each) => [
          ...amounts(each.charges),
          show(each.fee),
          show(each.total),
        ]);
      expect(credit(Option.some(percent("10")))).toEqual(
        Option.some([["2", "200 AUD"], "20 AUD", "180 AUD"]),
      );
      expect(credit(none)).toEqual(Option.some([["2", "200 AUD"], "0 AUD", "200 AUD"]));
      expect(
        Returns.replacedOf(done.next, all.next).map((each) => BigDecimal.format(each.quantity)),
      ).toEqual(["1"]);
      // Nothing is credited of what was never invoiced.
      const uninvoiced = Orders.settled(done.next, { invoiceRequests: [] });
      expect(Returns.creditOf(uninvoiced, all.next, none, mode)).toEqual(none);
    }),
  );

  it.effect("takes no more than shipped, or than was to come", () =>
    Effect.gen(function* () {
      const shipped = yield* shippedAndInvoiced();
      const lines = [returnLine("61", chairs, "3")];
      expect(refusal(Returns.expected(shipped, [returnLine("61", chairs, "5")]))).toBe(
        "sales.not-returnable",
      );
      const order = yield* Effect.fromResult(Returns.expected(shipped, lines));
      const stored = yield* returnOf(lines);
      const receiving = (...receipts: SalesReturn.ReceiveInput["lines"]) =>
        refusal(Returns.received(order, stored, { lines: receipts }));
      expect([
        receiving(back("61", "4")),
        receiving(back("69", "1")),
        receiving(back("61", "1"), back("61", "1", "scrap")),
        receiving(back("61", "1", "scrap"), back("61", "1", "scrap")),
      ]).toEqual(["sales.more-than-authorised", "NotFound", "sales.already-received", "allowed"]);
      expect(extents(Returns.unexpected(order, lines))).toEqual(["0 0 0", "0 0 0"]);

      const { order: mended, returned } = yield* Effect.fromResult(
        Returns.received(order, stored, { lines: [back("61", "3", "repair")] }),
      );
      expect([returned.next.status, ...extents(mended.next)]).toEqual([
        "received",
        "0 0 0",
        "0 0 0",
      ]);
    }),
  );
});

describe("a draft's lines", () => {
  const listed = lineFor(chairs, "4", "400", "100");
  const described = lineFor(fitting, "2", "190", "95", {
    kind: "service",
    variantId: none,
    listTotal: none,
  });

  it("want what staff give of them", () => {
    const wanted = Drafting.wantedOf(
      chairs,
      { variantId: variant, quantity: quantity("1"), unitPrice: money("5"), priceReason: "Old" },
      stamp,
    );
    expect(Option.map(wanted.manual, ({ price }) => price)).toEqual(
      Option.some({ reason: Option.some("Old"), ...stamp }),
    );
    const plain = Drafting.wantedOf(
      fitting,
      { description: "Fitting", quantity: quantity("1"), isDropship: true, selections: [] },
      stamp,
    );
    expect([plain.description, plain.isDropship, plain.manual]).toEqual(["Fitting", true, none]);
    expect(Option.isSome(Drafting.agreedOf(listed).fixed)).toBe(true);
    expect([
      Documents.setsPrice([{ variantId: variant, quantity: quantity("1") }]),
      Documents.setsPrice([
        { variantId: variant, quantity: quantity("1"), unitPrice: money("5"), priceReason: "Old" },
      ]),
    ]).toEqual([false, true]);
  });

  it.each<[string, Line.Line, Line.LineUpdate, string]>([
    ["another quantity", listed, { quantity: quantity("2") }, "allowed"],
    ["other words for a product", listed, { description: "Stool" }, "ValidationError"],
    ["other words for a service", described, { description: "Fitting" }, "allowed"],
    ["a reason for no price", listed, { priceReason: "Old" }, "ValidationError"],
    ["a price for no reason", listed, { unitPrice: Option.some(money("5")) }, "ValidationError"],
    [
      "a price and why",
      listed,
      { unitPrice: Option.some(money("5")), priceReason: "Old" },
      "allowed",
    ],
    ["a service's price", described, { unitPrice: Option.some(money("5")) }, "allowed"],
    ["the listed price again", listed, { unitPrice: none }, "allowed"],
    ["a listed price for a service", described, { unitPrice: none }, "ValidationError"],
  ])("can be given %s", (_, line, update, expected) => {
    expect(refusal(Drafting.changedOf(line, update, stamp))).toBe(expected);
  });

  it("share a discount, but for those whose price is kept", () => {
    const third = lineFor(desks, "1", "200", "200");
    const off = (discount: Line.Discount["off"], isKept = false) =>
      Result.match(
        Drafting.discounted(
          [listed, third, described],
          ({ id }) => isKept || id === fitting,
          Option.some({ off: discount, reason: "Loyal" }),
          AUD,
          mode,
        ),
        { onSuccess: Array.map(({ total }) => show(total)), onFailure: ({ _tag }) => _tag },
      );
    const amount = (each: Money.Money) => ({ _tag: "Amount" as const, amount: each });
    expect(off(amount(money("60")))).toEqual(["360 AUD", "180 AUD", "190 AUD"]);
    expect(off({ _tag: "Percentage", percentage: percent("50") })).toEqual([
      "200 AUD",
      "100 AUD",
      "190 AUD",
    ]);
    expect(off(amount(money("601")))).toBe("ValidationError");
    expect(off(amount(money("0")), true)).toEqual(["400 AUD", "200 AUD", "190 AUD"]);
    expect(Drafting.discounted([listed], () => false, none, AUD, mode)).toEqual(
      Result.succeed([listed]),
    );
  });

  it("need approval when they are cheaper than staff may give", () => {
    const at = (total: string) =>
      lineFor(chairs, "4", total, "100", { listTotal: Option.some(listed.total) });
    const largest = Option.some(percent("10"));
    expect([
      Drafting.approvalOf(at("360"), largest),
      Drafting.approvalOf(at("359.99"), largest),
      Drafting.approvalOf(at("0"), none),
      Drafting.approvalOf(described, largest),
      Drafting.approvalOf(lineFor(chairs, "1", "9", "9", { listTotal: none }), largest),
    ]).toEqual(["not-needed", "needed", "not-needed", "not-needed", "needed"]);
  });

  it.effect("are fulfilled as their product is", () =>
    Effect.gen(function* () {
      const sample = yield* sampleOf(Product.Product);
      const kindOf = (kind: Product.Kind, isDropship = false) =>
        Drafting.kindOf(new Product.Product({ ...fieldsOf(sample), kind }), isDropship);
      expect([
        kindOf("stocked", true),
        kindOf("stocked"),
        kindOf("consumable"),
        kindOf("kit"),
        kindOf("service"),
      ]).toEqual(["dropship", "goods", "goods", "kit", "service"]);
    }),
  );

  it("keep their discounts in proportion, and total with their tax", () => {
    const rule = DiscountRule.DiscountRuleId.make(idOf("71"));
    const line = lineFor(chairs, "4", "330", "100", {
      gross: money("400"),
      discounts: [{ discountRuleId: rule, name: "Bulk", amount: money("40") }],
      orderDiscount: money("30"),
      tax: Option.some(money("33")),
    });
    const half = Amounts.rescaled(line, decimal("4"), decimal("2"), mode);
    expect([half.gross, half.orderDiscount, half.total].map(show)).toEqual([
      "200 AUD",
      "15 AUD",
      "165 AUD",
    ]);
    expect(half.tax).toEqual(none);
    const { subtotal, payable, tax } = totals([line, described]);
    expect([show(subtotal), show(payable), Option.map(tax, show)]).toEqual([
      "550 AUD",
      "553 AUD",
      Option.some("33 AUD"),
    ]);
    expect(show(Line.payableOf(line, true))).toBe("330 AUD");
  });

  it("name a variant, or describe a thing with its price, and give a reason for a price", () => {
    const isLine = Schema.is(Line.LineInput);
    const amount = { quantity: quantity("1") };
    const listedThing = { ...amount, variantId: variant };
    const thing = { ...amount, description: "Delivery" };
    const unitPrice = money("5");
    expect([
      isLine(listedThing),
      isLine({ ...listedThing, unitPrice, priceReason: "Haggled" }),
      isLine({ ...thing, unitPrice }),
    ]).toEqual([true, true, true]);
    expect([
      isLine(amount),
      isLine({ ...listedThing, description: "Chairs" }),
      isLine({ ...listedThing, unitPrice }),
      isLine({ ...listedThing, priceReason: "Haggled" }),
      isLine(thing),
    ]).toEqual([false, false, false, false, false]);
  });

  it("wait for approval only where they need it", () => {
    const waiting = lineFor(chairs, "1", "10", "10", { approval: "needed" });
    const settled = Line.approved(waiting);
    expect([Line.needsApproval([described, waiting]), Line.needsApproval([settled])]).toEqual([
      true,
      false,
    ]);
    expect(settled.approval).toBe("given");
    expect(Line.approved(described)).toBe(described);
  });

  it.effect("are found by their id", () =>
    Effect.gen(function* () {
      const found = yield* Documents.lineOf({ lines: [listed] }, chairs);
      const { entity } = yield* Effect.flip(Documents.lineOf({ lines: [listed] }, desks));
      expect([found.id, entity]).toEqual([chairs, "SalesLine"]);
    }),
  );
});
