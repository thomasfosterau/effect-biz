/** What comes of goods that customers send back, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturnEvent from "@thomasfosterau/effect-biz/sales/SalesReturnEvent";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as SalesSubscriber from "../../src/sales/SalesSubscriber.ts";
import {
  amountOf,
  at,
  decimal,
  handleAll,
  Host,
  hoursOf,
  lineFor,
  newCustomer,
  newOrder,
  newProduct,
  newShop,
  quantity,
  refusalOf,
  ship,
  show,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const Arrived = DomainEvent.make(
  "test.warehouse.arrived",
  Schema.Struct({
    returnId: SalesReturn.SalesReturnId,
    lines: Schema.Array(
      Schema.Struct({ id: SalesReturn.ReturnLineId, quantity: Schema.BigDecimalFromString }),
    ),
  }),
);

/** An order of some mugs, all shipped, and all invoiced. */
const shipped = Effect.fnUntraced(function* (amount: string) {
  const { approval } = yield* Host;
  const orders = yield* SalesOrders.SalesOrders;
  const invoicing = yield* Invoicing.Invoicing;
  yield* Ref.set(approval, "approved");
  const shop = yield* newShop();
  const order = yield* newOrder([lineFor(shop.mug, amount), hoursOf("1")], shop.customerId);
  yield* orders.recordFulfilment(order.id, [ship(at(order, 0), amount)]);
  yield* invoicing.request(order.id);

  return { ...shop, order, line: at(order, 0) };
});

const back = (
  { id }: Pick<SalesOrder.OrderLine, "id">,
  amount: string,
  disposition: SalesReturn.Disposition = "restock",
) => ({ lineId: id, quantity: decimal(amount), reason: "damaged", disposition });

/** What was received of all that a return's lines are for. */
const all = ({ lines }: SalesReturn.SalesReturn) => ({
  lines: Array.map(lines, ({ id, quantity: each }) => ({ id, quantity: each.amount })),
});

/** Registers the cases over one storage. */
export const returnsSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Returns", storage, (test) => {
    test("come back whole, and are credited less the restocking fee", () =>
      Effect.gen(function* () {
        const returns = yield* SalesReturns.SalesReturns;
        const orders = yield* SalesOrders.SalesOrders;
        const { order, line } = yield* shipped("3");
        const { id } = yield* returns.request({ orderId: order.id, lines: [back(line, "3")] });
        const approved = yield* returns.approve(id);
        const received = yield* returns.receive(id, all(approved));
        expect(received.status).toBe("received");
        const completed = yield* returns.complete(id);
        const credit = yield* Effect.fromOption(completed.credit);
        expect([amountOf(credit.fee), amountOf(credit.total)]).toEqual(["3", "27"]);
        const events = yield* takeEvents(SalesReturnEvent);
        expect(Array.map(events, ({ type }) => type.replace("sales.return.", ""))).toEqual([
          "requested",
          "approved",
          "received",
          "credit-requested",
          "completed",
        ]);
        const { credits, lines, status } = yield* orders.get(order.id);
        expect(credits).toMatchObject([{ reference: id }]);
        expect(BigDecimal.format(at({ lines }, 0).returned)).toBe("3");
        expect(status).toBe("in-fulfilment");
        // None is left to send back, or to invoice.
        const again = returns.request({ orderId: order.id, lines: [back(line, "1")] });
        expect(yield* refusalOf(again)).toBe("sales.not-returnable");
        expect(yield* Invoicing.Invoicing.use((service) => service.invoiceable(order.id))).toEqual(
          [],
        );
      }));

    test("come back in parts, no more than were let", () =>
      Effect.gen(function* () {
        const returns = yield* SalesReturns.SalesReturns;
        const orders = yield* SalesOrders.SalesOrders;
        const { approval } = yield* Host;
        const { order, line } = yield* shipped("5");
        const orderId = order.id;
        const work = at(order, 1);
        const asked = yield* returns.request({ orderId, lines: [back(line, "3")] });
        const { id } = asked;
        const lineId = (yield* Effect.fromOption(Array.head(asked.lines))).id;
        const some = (amount: string, disposition?: SalesReturn.Disposition) => ({
          lines: [
            {
              id: lineId,
              quantity: decimal(amount),
              ...(disposition !== undefined && { disposition }),
            },
          ],
        });
        expect(
          yield* Effect.forEach(
            [
              returns.request({ orderId, lines: [back(line, "2"), back(line, "1")] }),
              returns.request({ orderId, lines: [back(work, "1")] }),
              returns.receive(id, some("1")),
              Effect.andThen(Ref.set(approval, "pending"), returns.approve(id)),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual([
          "sales.not-returnable",
          "sales.not-returnable",
          "InvalidTransition",
          "sales.approval-pending",
        ]);
        yield* Ref.set(approval, "approved");
        yield* returns.approve(id);
        // The box had a dent, so it is not to be sold again.
        const first = yield* returns.receive(id, some("1", "scrap"));
        expect(first.status).toBe("approved");
        expect(
          yield* Effect.forEach(
            [
              returns.receive(id, some("3")),
              returns.receive(id, some("1", "restock")),
              returns.reject(id, "Too late"),
              returns.complete(id),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual([
          "sales.more-than-authorised",
          "sales.already-received",
          "sales.already-received",
          "InvalidTransition",
        ]);
        const last = yield* returns.receive(id, { ...some("1"), isLast: true });
        expect(last.status).toBe("received");
        const done = yield* returns.complete(id);
        // Scrap costs no restocking.
        expect(show((yield* Effect.fromOption(done.credit)).total)).toBe("20 AUD");
        // What never came can be sent back later.
        const { lines } = yield* orders.get(orderId);
        const { returning, returned } = at({ lines }, 0);
        expect(Array.map([returning, returned], (each) => BigDecimal.format(each))).toEqual([
          "0",
          "2",
        ]);
        const later = returns.request({ orderId, lines: [back(line, "3")] });
        expect(yield* refusalOf(later)).toBe("Accepted");
      }));

    test("may be refused, which leaves the goods to be returned again", () =>
      Effect.gen(function* () {
        const returns = yield* SalesReturns.SalesReturns;
        const { order, line } = yield* shipped("1");
        const input = { orderId: order.id, lines: [back(line, "1")] };
        const { id } = yield* returns.request(input);
        expect((yield* returns.reject(id, "Worn")).status).toBe("rejected");
        expect(yield* refusalOf(returns.approve(id))).toBe("InvalidTransition");
        const again = yield* returns.request(input);
        const { items } = yield* returns.find({ eq: { orderId: order.id, status: "requested" } });
        expect(Array.map(items, (each) => each.id)).toEqual([again.id]);
      }));

    test("are replaced by an order that costs nothing, or mended, without a credit", () =>
      Effect.gen(function* () {
        const returns = yield* SalesReturns.SalesReturns;
        const orders = yield* SalesOrders.SalesOrders;
        const invoicing = yield* Invoicing.Invoicing;
        const { order, line } = yield* shipped("4");
        const { id } = yield* returns.request({
          orderId: order.id,
          lines: [back(line, "2", "replace"), back(line, "1", "repair")],
        });
        yield* returns.receive(id, all(yield* returns.approve(id)));
        const done = yield* returns.complete(id);
        expect(done.credit).toEqual(Option.none());
        const replacement = yield* orders.get(yield* Effect.fromOption(done.replacementOrderId));
        expect(replacement).toMatchObject({ status: "draft", returnId: Option.some(id) });
        expect(Array.map(replacement.lines, (each) => show(each.quantity))).toEqual(["2 EA"]);
        expect(amountOf(replacement.totals.payable)).toBe("0");
        const confirmed = yield* orders.confirm(replacement.id);
        expect(confirmed.status).toBe("confirmed");
        expect(yield* invoicing.invoiceable(order.id)).toEqual([]);
        // Three of the four are the customer's to send back: what was replaced is gone.
        const { lines } = yield* orders.get(order.id);
        expect(BigDecimal.format(at({ lines }, 0).returned)).toBe("2");
      }));

    test("follow what the warehouse says came, with a kit's components to put back", () =>
      Effect.gen(function* () {
        const returns = yield* SalesReturns.SalesReturns;
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug, price } = yield* shipped("1");
        const box = yield* newProduct("Gift box", price("25"), {
          packs: [],
          kit: {
            components: [{ choices: [{ variantId: mug.variantId, quantity: quantity("2") }] }],
            pricing: { _tag: "Listed" },
          },
        });
        const order = yield* newOrder([lineFor(box, "3")], customerId);
        yield* orders.recordFulfilment(order.id, [ship(at(order, 0), "6")]);
        const asked = yield* returns.request({
          orderId: order.id,
          lines: [back(at(order, 0), "2")],
        });
        yield* returns.approve(asked.id);
        const subscriber = yield* SalesSubscriber.recordReceipts(
          "test.record-receipts",
          [Arrived],
          ({ payload }) => [payload],
        );
        yield* UnitOfWork.transaction(
          EventRecorder.record(
            Arrived.of({
              aggregate: { kind: "Receipt", id: "GR-1", version: 1 },
              payload: { returnId: asked.id, ...all(asked) },
            }),
          ),
        );
        yield* takeEvents(SalesReturnEvent);
        const event = yield* Effect.fromOption(Array.head(yield* handleAll(subscriber)));
        yield* subscriber.handle(event);
        const events = yield* takeEvents(SalesReturnEvent);
        expect(events).toMatchObject([
          {
            type: "sales.return.received",
            payload: {
              lines: [
                {
                  disposition: "restock",
                  quantity: { amount: "2" },
                  parts: [{ variantId: mug.variantId, quantity: { amount: "4", unit: "EA" } }],
                },
              ],
            },
          },
        ]);
        // None of it was invoiced, so there is nothing to credit.
        expect((yield* returns.complete(asked.id)).credit).toEqual(Option.none());
      }));
  });

/** Registers the cases of what documents do about parties and products. */
export const followingSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Sales documents", storage, (test) => {
    test("follow a customer who was merged", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const quotations = yield* Quotations.Quotations;
        const orders = yield* SalesOrders.SalesOrders;
        const returns = yield* SalesReturns.SalesReturns;
        const { customerId, order, line } = yield* shipped("1");
        const survivorId = yield* newCustomer("Survivor Pty Ltd");
        const other = yield* quotations.create({
          customerId: survivorId,
          billToId: customerId,
          salesRepId: customerId,
        });
        const { id } = yield* returns.request({ orderId: order.id, lines: [back(line, "1")] });
        yield* parties.merge(survivorId, [customerId]);
        yield* handleAll(yield* SalesSubscriber.repointMerged);
        const quotation = yield* quotations.get(other.id);
        const moved = yield* orders.get(order.id);
        expect([
          quotation.billTo.partyId,
          quotation.salesRepId,
          moved.customerId,
          moved.shipTo.partyId,
          (yield* returns.get(id)).customerId,
        ]).toEqual([survivorId, Option.some(survivorId), survivorId, survivorId, survivorId]);
        expect(moved.billTo.legalName).toBe("Buyer Pty Ltd");
      }));

    test("take a product's new name only as drafts", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const quotations = yield* Quotations.Quotations;
        const products = yield* Products.Products;
        const { customerId, mug, order } = yield* shipped("1");
        const input = { customerId, lines: [lineFor(mug)] };
        const draft = yield* orders.create(input);
        const quotation = yield* quotations.create(input);
        yield* products.update(mug.id, { name: "Tall mug" });
        yield* handleAll(yield* SalesSubscriber.refreshProducts);
        expect([
          at(yield* orders.get(draft.id), 0).description,
          (yield* Effect.fromOption(Array.head((yield* quotations.get(quotation.id)).lines)))
            .description,
          at(yield* orders.get(order.id), 0).description,
        ]).toEqual(["Tall mug", "Tall mug", "Mug"]);
      }));
  });
