/** What purchase orders do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as DropshipSubscriber from "../../src/purchasing/DropshipSubscriber.ts";
import type * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as PurchasingSubscriber from "../../src/purchasing/PurchasingSubscriber.ts";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import { newCustomer, newList } from "../sales/fixtures.ts";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import {
  amountOf,
  as,
  at,
  day,
  decide,
  decimal,
  first,
  handleAll,
  hoursOf,
  lineFor,
  money,
  newRange,
  newSupplier,
  percent,
  quantity,
  refusalOf,
  rule,
  sells,
  sentOrder,
  show,
  sydney,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const usd = Currency.make("USD");

const tower = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

const typesOf = Effect.map(takeEvents(PurchaseOrderEvent), (events) =>
  Array.map(events, ({ type }) => type.replace("purchasing.order.", "")),
);

/** An approved requisition for some lines. */
const approved = Effect.fnUntraced(function* (
  input: Parameters<PurchaseRequisitions.Service["create"]>[0],
) {
  const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
  const { id } = yield* requisitions.create(input);
  return yield* requisitions.submit(id);
});

const arrived = (
  reference: string,
  { id }: Pick<PurchaseOrder.OrderLine, "id">,
  amount: string,
): PurchaseOrder.ReceiveInput => ({
  reference,
  lines: [{ lineId: id, quantity: quantity(amount) }],
});

/** Registers the cases over one storage. */
export const ordersSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Purchase orders", storage, (test) => {
    test("buy on the supplier's terms: their unit, minimum, multiple, price and days", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const terms = yield* SupplierProducts.SupplierProducts;
        const { clay, mug, nib } = yield* newRange();
        const known = first(
          (yield* terms.find({ eq: { variantId: mug.variantId, supplierId: clay } })).items,
        );
        yield* terms.update(known.id, {
          minimumQuantity: Option.some(decimal("20")),
          multiple: Option.some(decimal("8")),
        });
        const order = yield* orders.create({
          supplierId: clay,
          deliverTo: sydney,
          lines: [lineFor(mug, "3"), lineFor(nib, "30"), hoursOf("2")],
        });
        expect(order).toMatchObject({
          number: "PO-0001",
          status: "draft",
          orderedOn: "1970-01-01",
        });
        expect(
          Array.map(order.lines, (line) => [
            line.kind,
            show(line.quantity),
            show(line.unitPrice),
            show(line.total),
            Option.getOrNull(line.expectedOn),
          ]),
        ).toEqual([
          ["goods", "24 EA", "4 AUD", "96 AUD", "1970-01-08"],
          ["goods", "3 DZN", "24 AUD", "72 AUD", "1970-01-11"],
          ["direct", "2 HUR", "95 AUD", "190 AUD", "1970-01-08"],
        ]);
        expect(at(order, 0)).toMatchObject({
          supplierSku: Option.some("CL-MUG"),
          taxCategory: Option.some("gst"),
        });
        expect(Option.map(at(order, 1).contents, show)).toEqual(Option.some("12 EA"));
        expect(show(order.totals.total)).toBe("358 AUD");
      }));

    test("take a price, a discount and freight in place of the terms", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug } = yield* newRange();
        const order = yield* orders.create({
          supplierId: clay,
          lines: [
            {
              ...lineFor(mug, "3"),
              unitPrice: money("3.35"),
              discount: percent("10"),
              freight: money("7"),
            },
          ],
        });
        // 3 x 3.35 less a tenth is 9.045.
        expect([
          show(at(order, 0).total),
          show(order.totals.subtotal),
          show(order.totals.freight),
        ]).toEqual(["16.05 AUD", "9.05 AUD", "7 AUD"]);
        const next = yield* orders.updateLine(order.id, at(order, 0).id, {
          quantity: decimal("5"),
          discount: Option.none(),
          freight: Option.none(),
        });
        expect(show(next.totals.total)).toBe("16.75 AUD");
      }));

    test("refuse what nobody sells, may be bought, or is priced in another currency", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const products = yield* Products.Products;
        const { clay, kiln, mug, nib } = yield* newRange();
        const { id } = yield* orders.create({ supplierId: kiln });
        expect(yield* refusalOf(orders.addLine(id, lineFor(nib)))).toBe("purchasing.no-price");
        yield* products.update(mug.id, { isPurchasable: false });
        expect(yield* refusalOf(orders.addLine(id, lineFor(mug)))).toBe(
          "purchasing.not-purchasable",
        );
        const abroad = yield* orders.create({ supplierId: clay, currency: usd });
        expect(yield* refusalOf(orders.addLine(abroad.id, hoursOf("1")))).toBe("ValidationError");
      }));

    test("are drafted from a requisition, one for each supplier and destination", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const { clay, kiln, mug, nib } = yield* newRange();
        const perth: Document.Destination = { _tag: "Warehouse", warehouseId: "PER" };
        const requisition = yield* approved({
          department: "studio",
          deliverTo: sydney,
          lines: [
            lineFor(mug, "6"),
            lineFor(nib, "12"),
            { ...lineFor(mug, "2"), supplierId: kiln },
            { ...lineFor(mug, "1"), deliverTo: perth },
          ],
        });
        const made = yield* orders.createFromRequisition(requisition.id);
        expect(
          Array.map(made, ({ number, supplierId, department, deliverTo, totals }) => [
            number,
            supplierId === clay ? "clay" : "kiln",
            department,
            Option.exists(deliverTo, (to) => "warehouseId" in to && to.warehouseId === "PER"),
            amountOf(totals.total),
          ]),
        ).toEqual([
          ["PO-0001", "clay", Option.some("studio"), false, "48"],
          ["PO-0002", "kiln", Option.some("studio"), false, "10"],
          ["PO-0003", "clay", Option.some("studio"), true, "4"],
        ]);
        const original = first(made);
        const sourced = yield* requisitions.get(requisition.id);
        expect(sourced.status).toBe("sourced");
        expect(
          Array.map(sourced.lines, ({ orderId }) => Option.contains(orderId, original.id)),
        ).toEqual([true, true, false, false]);
        expect(
          Array.map(
            (yield* orders.find({ requisitionIds: [requisition.id] })).items,
            ({ id }) => id,
          ),
        ).toEqual(Array.map(made, ({ id }) => id));

        // What an order does not buy any more may be ordered again.
        yield* orders.removeLine(original.id, at(original, 1).id);
        expect((yield* requisitions.get(requisition.id)).status).toBe("approved");
        const [again, ...none] = yield* orders.createFromRequisition(requisition.id);
        expect([again?.lines.length, none.length]).toEqual([1, 0]);
        yield* orders.cancel(original.id);
        const freed = yield* requisitions.get(requisition.id);
        expect(Array.map(freed.lines, ({ orderId }) => Option.isNone(orderId))).toEqual([
          true,
          false,
          false,
          false,
        ]);
        expect(yield* refusalOf(requisitions.revise(requisition.id))).toBe(
          "purchasing.already-sourced",
        );
      }));

    test("need a requisition that is approved, and somebody to buy of", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const { kiln } = yield* newRange();
        const { id } = yield* requisitions.create({
          lines: [{ description: "Desk", quantity: quantity("2"), estimatedPrice: money("400") }],
        });
        expect(yield* refusalOf(orders.createFromRequisition(id))).toBe("InvalidTransition");
        yield* requisitions.submit(id);
        expect(yield* refusalOf(orders.createFromRequisition(id))).toBe("purchasing.no-supplier");
        const order = first(yield* orders.createFromRequisition(id, { supplierId: kiln }));
        // Nobody has terms for a desk, so it costs what was estimated.
        expect(show(order.totals.total)).toBe("800 AUD");
        expect(yield* refusalOf(orders.createFromRequisition(id).pipe(as("lee")))).toBe(
          "Forbidden",
        );
      }));

    test("name the supplier's payment terms, unless they say otherwise", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug } = yield* newRange();
        const monthly = yield* newSupplier("Monthly Pty Ltd", { paymentTerms: "20TH" });
        yield* sells(monthly, mug, "10");
        const theirs = yield* orders.create({ supplierId: monthly, lines: [lineFor(mug)] });
        const ours = yield* orders.create({ supplierId: monthly, paymentTerms: "NET30" });
        const none = yield* orders.create({ supplierId: clay });
        const cleared = yield* orders.update(theirs.id, { paymentTerms: Option.none() });
        expect(
          Array.map([theirs, ours, none, cleared], ({ paymentTerms }) => paymentTerms),
        ).toEqual([Option.some("20TH"), Option.some("NET30"), Option.none(), Option.none()]);
      }));

    test("are approved, rejected and sent, and only complete ones are submitted", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { mug } = yield* newRange();
        const strict = yield* newSupplier("Strict Pty Ltd", { minimumOrder: money("100") });
        yield* sells(strict, mug, "10");
        const { id } = yield* orders.create({ supplierId: strict });
        expect(yield* refusalOf(orders.submit(id))).toBe("purchasing.no-lines");
        const { lines } = yield* orders.addLine(id, lineFor(mug, "9"));
        expect(yield* refusalOf(orders.submit(id))).toBe("purchasing.no-destination");
        yield* orders.update(id, { deliverTo: Option.some(sydney) });
        expect(yield* refusalOf(orders.submit(id))).toBe("purchasing.below-minimum-order");
        yield* orders.updateLine(id, at({ lines }, 0).id, { quantity: decimal("200") });
        const submitted = yield* orders.submit(id);
        expect(submitted.status).toBe("submitted");
        expect(yield* refusalOf(orders.send(id))).toBe("InvalidTransition");
        yield* decide(submitted, "reject");
        expect(yield* orders.get(id)).toMatchObject({ status: "draft" });
        yield* decide(yield* orders.submit(id), "approve");
        const ready = yield* orders.get(id);
        expect(ready.status).toBe("approved");
        expect(Option.map(ready.approved, ({ by, total }) => [by, show(total)])).toEqual(
          Option.some(["bo", "2000 AUD"]),
        );
        expect((yield* orders.send(id)).status).toBe("sent");
        expect(yield* typesOf).toEqual([
          "created",
          "updated",
          "updated",
          "updated",
          "submitted",
          "rejected",
          "submitted",
          "approved",
          "sent",
        ]);
      }));

    test("change by a revision once they are sent, never below what arrived", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const receiving = yield* Receiving.Receiving;
        const { clay, mug } = yield* newRange();
        const order = yield* sentOrder(clay, [lineFor(mug, "100")]);
        const line = at(order, 0);
        expect(yield* refusalOf(orders.addLine(order.id, lineFor(mug)))).toBe("InvalidTransition");
        yield* receiving.receive(order.id, arrived("GR-1", line, "40"));
        const amend = (amount: string) =>
          orders.amend(order.id, {
            reason: "Less room",
            lines: [{ lineId: line.id, quantity: decimal(amount) }],
          });
        expect(yield* refusalOf(amend("39"))).toBe("purchasing.already-received");
        const less = yield* amend("60");
        expect([less.status, show(less.totals.total)]).toEqual(["partially-received", "240 AUD"]);
        expect(less.amendments).toMatchObject([
          {
            revision: 2,
            made: { reason: Option.some("Less room") },
            changes: [{ field: "quantity", from: Option.some("100 EA"), to: Option.some("60 EA") }],
          },
        ]);
        // What the order was approved for still covers it.
        expect(yield* amend("90")).toMatchObject({ proposal: Option.none() });
        expect((yield* amend("90")).amendments).toHaveLength(2);
      }));

    test("keep each line's dimensions, which an amendment may change", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug } = yield* newRange();
        const order = yield* sentOrder(clay, [
          { ...lineFor(mug, "100"), dimensions: { project: tower } },
          lineFor(mug, "20"),
        ]);
        expect(Array.map(order.lines, ({ dimensions }) => dimensions)).toEqual([
          { project: tower },
          {},
        ]);
        const { id: lineId } = at(order, 1);
        const amended = yield* orders.amend(order.id, {
          lines: [{ lineId, dimensions: { project: tower } }],
        });
        expect(show(amended.totals.total)).toBe(show(order.totals.total));
        expect(Array.map(amended.amendments, ({ changes }) => changes)).toEqual([
          [
            {
              lineId: Option.some(lineId),
              field: "dimensions",
              from: Option.none(),
              to: Option.some(`project=${tower}`),
            },
          ],
        ]);
      }));

    test("wait for approval of an amendment that costs more than was approved", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug } = yield* newRange();
        const order = yield* sentOrder(clay, [lineFor(mug, "100")]);
        const amend = (amount: string) =>
          orders.amend(order.id, {
            lines: [{ lineId: at(order, 0).id, quantity: decimal(amount) }],
            addLines: [hoursOf("1")],
          });
        const waiting = yield* amend("300");
        expect(waiting.status).toBe("sent");
        expect(show(waiting.totals.total)).toBe("400 AUD");
        expect(Option.map(waiting.proposal, ({ total }) => show(total))).toEqual(
          Option.some("1295 AUD"),
        );
        expect(yield* refusalOf(amend("200"))).toBe("purchasing.amendment-pending");
        yield* decide({ submission: waiting.proposal }, "reject");
        expect(yield* orders.get(order.id)).toMatchObject({
          proposal: Option.none(),
          amendments: [],
        });

        const again = yield* amend("300");
        yield* decide({ submission: again.proposal }, "approve");
        const larger = yield* orders.get(order.id);
        expect(show(larger.totals.total)).toBe("1295 AUD");
        expect(larger.lines).toHaveLength(2);
        expect(Option.map(larger.approved, ({ total }) => show(total))).toEqual(
          Option.some("1295 AUD"),
        );
      }));

    test("drop an approved amendment that leaves less than arrived meanwhile", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const receiving = yield* Receiving.Receiving;
        const { clay, mug, nib } = yield* newRange();
        const order = yield* sentOrder(clay, [lineFor(mug, "100"), lineFor(nib, "12")]);
        const waiting = yield* orders.amend(order.id, {
          lines: [
            { lineId: at(order, 0).id, quantity: decimal("10") },
            { lineId: at(order, 1).id, quantity: decimal("100") },
          ],
        });
        yield* receiving.receive(order.id, arrived("GR-1", at(order, 0), "50"));
        yield* typesOf;
        yield* decide({ submission: waiting.proposal }, "approve");
        expect(yield* typesOf).toEqual(["rejected"]);
        const kept = yield* orders.get(order.id);
        expect([show(at(kept, 0).quantity), Option.isNone(kept.proposal)]).toEqual([
          "100 EA",
          true,
        ]);
      }));

    test("cancel what has not arrived, and close once all of the rest has", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const receiving = yield* Receiving.Receiving;
        const { mug, nib } = yield* newRange();
        const requisition = yield* approved({
          deliverTo: sydney,
          lines: [lineFor(mug, "10"), lineFor(nib, "24")],
        });
        const draft = first(yield* orders.createFromRequisition(requisition.id));
        const [mugs, nibs] = [at(draft, 0), at(draft, 1)];
        yield* orders.submit(draft.id);
        yield* orders.send(draft.id);
        yield* receiving.receive(draft.id, arrived("GR-1", mugs, "4"));
        expect(yield* refusalOf(orders.close(draft.id))).toBe("InvalidTransition");
        expect(
          yield* refusalOf(
            orders.cancel(draft.id, { lines: [{ lineId: mugs.id, quantity: decimal("7") }] }),
          ),
        ).toBe("purchasing.already-received");
        const some = yield* orders.cancel(draft.id, {
          lines: [{ lineId: mugs.id, quantity: decimal("1") }],
        });
        expect([some.status, amountOf(at(some, 0).quantity)]).toEqual(["partially-received", "9"]);
        const rest = yield* orders.cancel(draft.id, { reason: "Discontinued" });
        expect(
          Array.map(rest.lines, (line) => [
            show(line.quantity),
            BigDecimal.format(line.cancelled),
            show(line.total),
          ]),
        ).toEqual([
          ["4 EA", "6", "16 AUD"],
          ["0 DZN", "2", "0 AUD"],
        ]);
        expect(rest.status).toBe("received");
        expect(yield* refusalOf(orders.cancel(draft.id))).toBe("purchasing.nothing-to-cancel");
        // The nibs may be ordered again, and the mugs that came are bought.
        const { lines } = yield* requisitions.get(requisition.id);
        expect(Array.map(lines, ({ orderId }) => Option.isSome(orderId))).toEqual([true, false]);
        expect(nibs.id).not.toBe(mugs.id);

        expect((yield* orders.close(draft.id)).status).toBe("closed");
        yield* orders.archive(draft.id);
        yield* orders.restore(draft.id);
        expect((yield* orders.reopen(draft.id)).status).toBe("received");
      }));

    test("are cancelled as a whole when nothing of them came", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const { clay, mug } = yield* newRange();
        const sent = yield* sentOrder(clay, [lineFor(mug, "5")]);
        expect((yield* orders.cancel(sent.id)).status).toBe("cancelled");
        const waiting = yield* orders.create({
          supplierId: clay,
          deliverTo: sydney,
          lines: [lineFor(mug, "500")],
        });
        const submitted = yield* orders.submit(waiting.id);
        expect((yield* orders.cancel(waiting.id)).status).toBe("cancelled");
        expect(yield* refusalOf(rule(submitted, "approve"))).toBe("InvalidTransition");
      }));

    test("have the supplier ship what a customer bought, and tell the sales order", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const requisitions = yield* PurchaseRequisitions.PurchaseRequisitions;
        const receiving = yield* Receiving.Receiving;
        const sales = yield* SalesOrders.SalesOrders;
        const items = yield* PriceListItems.PriceListItems;
        const { clay, mug } = yield* newRange();
        const customerId = yield* newCustomer("Buyer Pty Ltd");
        const list = yield* newList();
        yield* items.create({
          priceListId: list.id,
          targetKind: "product",
          targetId: mug.id,
          unit: quantity("1").unit,
          breaks: [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money("10") } }],
        });
        const sold = yield* sales.create({
          customerId,
          lines: [
            {
              ...lineFor(mug, "2", "DZN"),
              isDropship: true,
              dimensions: { project: tower },
            },
          ],
        });
        yield* sales.confirm(sold.id);
        yield* handleAll(yield* DropshipSubscriber.requestDropships);

        const requisition = first((yield* requisitions.find({ partyIds: [customerId] })).items);
        expect(requisition).toMatchObject({ source: "dropship", status: "draft" });
        yield* requisitions.submit(requisition.id);
        const order = first(yield* orders.createFromRequisition(requisition.id));
        expect([order.supplierId, at(order, 0).kind, show(at(order, 0).quantity)]).toEqual([
          clay,
          "dropship",
          "24 EA",
        ]);
        expect(at(order, 0).dimensions).toEqual({ project: tower });
        expect(Option.map(order.shipTo, ({ partyId }) => partyId)).toEqual(Option.some(customerId));
        expect((yield* orders.find({ salesOrderIds: [sold.id] })).items).toHaveLength(1);
        expect((yield* orders.find({ customerIds: [customerId] })).items).toHaveLength(1);
        yield* orders.submit(order.id);
        yield* orders.send(order.id);

        const line = at(order, 0);
        expect(yield* refusalOf(receiving.receive(order.id, arrived("GR-1", line, "12")))).toBe(
          "ValidationError",
        );
        const tell = Effect.flatMap(DropshipSubscriber.shipDropships, handleAll);
        yield* receiving.confirmShipment(order.id, arrived("ASN-1", line, "12"));
        yield* tell;
        expect(yield* sales.get(sold.id)).toMatchObject({ status: "in-fulfilment" });
        yield* receiving.confirmShipment(order.id, arrived("ASN-1", line, "12"));
        yield* receiving.confirmShipment(order.id, arrived("ASN-2", line, "12"));
        yield* tell;
        expect((yield* sales.get(sold.id)).status).toBe("fulfilled");
        expect((yield* orders.get(order.id)).status).toBe("received");
      }));

    test("come from another system as far as they had come there", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const receiving = yield* Receiving.Receiving;
        const { clay, mug } = yield* newRange();
        const former = {
          supplierId: clay,
          deliverTo: sydney,
          formerNumber: "OLD-PO-9",
          orderedOn: day("1969-12-01"),
          lines: [
            {
              variantId: mug.variantId,
              quantity: quantity("10"),
              unitPrice: money("4"),
              discount: percent("10"),
              received: decimal("6"),
              billed: decimal("4"),
            },
            { ...hoursOf("2"), received: decimal("2") },
          ],
        };
        const { id } = yield* orders.carryOver(former);
        // Nobody is asked, and nothing else is heard of what had happened.
        expect(yield* typesOf).toEqual(["carried-over"]);
        const order = yield* orders.get(id);
        expect(order).toMatchObject({
          number: "PO-0001",
          formerNumber: Option.some("OLD-PO-9"),
          orderedOn: "1969-12-01",
          status: "partially-received",
          hasUnbilled: true,
          paymentStatus: Option.none(),
        });
        expect(
          Array.map(order.lines, (line) => [
            BigDecimal.format(line.received),
            BigDecimal.format(line.billed),
            show(line.billedAmount),
          ]),
        ).toEqual([
          ["6", "4", "14.4 AUD"],
          ["2", "0", "0 AUD"],
        ]);
        expect((yield* orders.find({ formerNumbers: ["OLD-PO-9"] })).items).toHaveLength(1);
        expect((yield* orders.find({ formerNumbers: ["OLD-PO-8"] })).items).toEqual([]);

        expect(
          yield* refusalOf(
            receiving
              .recordBill(id, {
                reference: "B-1",
                lines: [{ lineId: at(order, 0).id, quantity: quantity("2"), amount: money("7.2") }],
              })
              .pipe(
                Effect.andThen(
                  orders.amend(id, {
                    lines: [{ lineId: at(order, 0).id, quantity: decimal("5") }],
                  }),
                ),
              ),
          ),
        ).toBe("purchasing.already-received");
        const { lines } = yield* orders.cancel(id);
        expect(show(at({ lines }, 0).quantity)).toBe("6 EA");
        expect((yield* orders.close(id)).status).toBe("closed");

        const { deliverTo: _, ...nowhere } = former;
        expect(yield* refusalOf(orders.carryOver(nowhere))).toBe("purchasing.no-destination");
        expect(
          yield* refusalOf(orders.carryOver({ ...former, orderedOn: day("1970-02-01") })),
        ).toBe("ValidationError");
        expect(yield* refusalOf(orders.carryOver(former).pipe(as("bo")))).toBe("Forbidden");
      }));

    test("from another system that go to a customer were shipped by the supplier", () =>
      Effect.gen(function* () {
        const orders = yield* PurchaseOrders.PurchaseOrders;
        const receiving = yield* Receiving.Receiving;
        const { clay, mug } = yield* newRange();
        const customerId = yield* newCustomer("Cafe");
        const order = yield* orders.carryOver({
          supplierId: clay,
          deliverTo: { _tag: "Customer", partyId: customerId },
          formerNumber: "OLD-PO-10",
          orderedOn: day("1970-01-01"),
          lines: [
            {
              variantId: mug.variantId,
              quantity: quantity("10"),
              unitPrice: money("4"),
              received: decimal("6"),
            },
          ],
        });
        expect(Array.map(order.receipts, ({ kind }) => kind)).toEqual(["shipped"]);
        const all = yield* receiving.confirmShipment(order.id, arrived("ASN-1", at(order, 0), "4"));
        expect(all.status).toBe("received");
      }));

    test("keep what they paid as the last price of the terms", () =>
      Effect.gen(function* () {
        const terms = yield* SupplierProducts.SupplierProducts;
        const { clay, mug } = yield* newRange();
        const { orderedOn } = yield* sentOrder(clay, [
          { ...lineFor(mug, "5"), unitPrice: money("3"), discount: percent("50") },
        ]);
        yield* handleAll(yield* PurchasingSubscriber.recordLastPrices);
        const { items } = yield* terms.find({
          eq: { variantId: mug.variantId, supplierId: clay },
        });
        const paid = Option.map(first(items).lastPrice, ({ price, on }) => [show(price), on]);
        expect(paid).toEqual(Option.some(["1.5 AUD", orderedOn]));
        expect(orderedOn).toBe(day("1970-01-01"));
      }));
  });
