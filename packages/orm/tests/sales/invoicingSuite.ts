/** What of an order is invoiced and when, whatever stores its data. */
import { expect } from "vite-plus/test";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesSubscriber from "../../src/sales/SalesSubscriber.ts";
import {
  amountOf,
  at,
  decimal,
  handleAll,
  Host,
  hoursOf,
  lineFor,
  money,
  newOrder,
  newShop,
  quantity,
  refusalOf,
  ship,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const Shipped = DomainEvent.make(
  "test.warehouse.shipped",
  Schema.Struct({ orderId: SalesOrder.SalesOrderId, lines: Schema.Array(SalesOrder.LineQuantity) }),
);

/** What was asked for so far, as quantities and amounts of each line. */
const askedOf = ({ invoiceRequests }: SalesOrder.SalesOrder) =>
  Array.map(invoiceRequests, ({ charges }) =>
    Array.map(charges, ({ quantity: each, amount }) => [BigDecimal.format(each), amountOf(amount)]),
  );

const total = (order: SalesOrder.SalesOrder) =>
  BigDecimal.format(
    BigDecimal.sumAll(
      Array.flatMap(order.invoiceRequests, ({ charges }) =>
        Array.map(charges, ({ amount }) => amount.amount),
      ),
    ),
  );

/** Registers the cases over one storage. */
export const invoicingSuite = <Failure>(storage: Storage<Failure>): void =>
  suite("Invoicing", storage, (test) => {
    Array.forEach(
      [
        // Three mugs at 10 and two hours at 95, less a dollar in all.
        [
          "on-order",
          {
            confirmed: [
              [
                ["3", "29.86"],
                ["2", "189.14"],
              ],
            ],
            first: [],
            delivered: [],
            rest: [],
          },
        ],
        [
          "on-shipment",
          {
            confirmed: [],
            first: [[["1", "9.95"]]],
            delivered: [[["2", "189.14"]]],
            rest: [[["2", "19.91"]]],
          },
        ],
        [
          "on-delivery",
          {
            confirmed: [],
            first: [],
            delivered: [
              [
                ["1", "9.95"],
                ["2", "189.14"],
              ],
            ],
            rest: [[["2", "19.91"]]],
          },
        ],
        ["manual", { confirmed: [], first: [], delivered: [], rest: [] }],
      ] as const,
      ([policy, expected]) => {
        test(`${policy}: is asked for by itself as goods ship and work is done`, () =>
          Effect.gen(function* () {
            const orders = yield* SalesOrders.SalesOrders;
            const { customerId, mug } = yield* newShop();
            const { id } = yield* orders.create({
              customerId,
              lines: [lineFor(mug, "3"), hoursOf("2")],
              invoicing: policy,
              discount: { off: { _tag: "Amount", amount: money("1") }, reason: "Goodwill" },
            });
            let seen = 0;
            /** What is newly asked for once the events so far were handled, twice over. */
            const subscriber = yield* SalesSubscriber.requestInvoices;
            const asked = handleAll(subscriber).pipe(
              Effect.andThen(orders.get(id)),
              Effect.map((order) => {
                const all = askedOf(order);
                const fresh = all.slice(seen);
                seen = all.length;
                return fresh;
              }),
            );
            const order = yield* orders.confirm(id);
            const [goods, work] = [at(order, 0), at(order, 1)];
            const deliver = (amount: string): SalesOrder.Movement => ({
              ...ship(goods, amount),
              kind: "delivered",
            });
            const confirmed = yield* asked;
            yield* orders.recordFulfilment(id, [ship(goods, "1")]);
            const first = yield* asked;
            yield* orders.recordFulfilment(id, [deliver("1")]);
            yield* orders.deliver(id, [{ lineId: work.id, quantity: decimal("2") }]);
            const delivered = yield* asked;
            yield* orders.recordFulfilment(id, [ship(goods, "2"), deliver("2")]);
            const rest = yield* asked;
            expect({ confirmed, first, delivered, rest }).toEqual(expected);
          }));
      },
    );

    test("by milestones: each lets its share be invoiced, and the last leaves no cent", () =>
      Effect.gen(function* () {
        const invoicing = yield* Invoicing.Invoicing;
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId } = yield* newShop();
        const milestones = Array.map(["Design", "Build", "Handover"], (name) => ({
          name,
          weight: decimal("1"),
        }));
        const none = yield* orders.create({
          customerId,
          lines: [hoursOf("1")],
          invoicing: "milestone",
        });
        expect(yield* refusalOf(orders.confirm(none.id))).toBe("sales.no-milestones");
        const order = yield* newOrder([hoursOf("1", "100")], customerId, {
          invoicing: "milestone",
          milestones,
        });
        const subscriber = yield* SalesSubscriber.requestInvoices;
        yield* Effect.forEach(
          order.milestones,
          ({ id }) =>
            Effect.gen(function* () {
              yield* invoicing.completeMilestone(order.id, id);
              yield* invoicing.completeMilestone(order.id, id);
              yield* handleAll(subscriber);
            }),
          { concurrency: 1, discard: true },
        );
        const done = yield* orders.get(order.id);
        expect(askedOf(done)).toEqual([[["0", "33.33"]], [["0", "33.34"]], [["0", "33.33"]]]);
        expect(total(done)).toBe("100");
      }));

    test("is asked for by hand, up to what may be", () =>
      Effect.gen(function* () {
        const invoicing = yield* Invoicing.Invoicing;
        const orders = yield* SalesOrders.SalesOrders;
        const { approval } = yield* Host;
        const { customerId, mug } = yield* newShop();
        const { id, lines } = yield* newOrder([lineFor(mug, "4")], customerId, {
          invoicing: "manual",
        });
        const lineId = (yield* Effect.fromOption(Array.head(lines))).id;
        const some = (amount: string) => [{ lineId, quantity: decimal(amount) }];
        const held = yield* orders.placeHold(id, "Checking");
        expect(yield* refusalOf(invoicing.request(id))).toBe("sales.on-hold");
        yield* Ref.set(approval, "approved");
        yield* orders.releaseHold(id, (yield* Effect.fromOption(Array.head(held.holds))).id);
        expect(yield* refusalOf(invoicing.request(id, some("5")))).toBe("sales.not-invoiceable");
        yield* takeEvents(SalesOrderEvent);
        const asked = yield* invoicing.request(id, some("1"));
        const [event] = yield* takeEvents(SalesOrderEvent);
        expect(event).toMatchObject({
          type: "sales.order.invoice-requested",
          payload: { currency: "AUD", lines: [{ quantity: "1", unit: "EA", taxCategory: "gst" }] },
        });
        const requestId = (yield* Effect.fromOption(Array.head(asked.invoiceRequests))).id;
        yield* invoicing.recordInvoiced(id, requestId, "INV-1");
        // Finance may say so twice, and not something else.
        yield* invoicing.recordInvoiced(id, requestId, "INV-1");
        expect(yield* refusalOf(invoicing.recordInvoiced(id, requestId, "INV-2"))).toBe(
          "InvalidTransition",
        );
        expect(yield* refusalOf(invoicing.withdraw(id, requestId))).toBe("InvalidTransition");
        const rest = yield* invoicing.request(id);
        expect(askedOf(rest)).toEqual([[["1", "10"]], [["3", "30"]]]);
        expect(yield* refusalOf(invoicing.request(id))).toBe("sales.nothing-to-invoice");
        yield* invoicing.withdraw(
          id,
          (yield* Effect.fromOption(Array.last(rest.invoiceRequests))).id,
        );
        const [open] = yield* invoicing.invoiceable(id);
        expect(open === undefined ? "" : amountOf(open.amount)).toBe("30");
      }));

    test("keeps an order from falling below what is invoiced until it is credited", () =>
      Effect.gen(function* () {
        const invoicing = yield* Invoicing.Invoicing;
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const order = yield* newOrder([lineFor(mug, "4")], customerId, { invoicing: "on-order" });
        const { id } = order;
        const lineId = at(order, 0).id;
        yield* invoicing.request(id);
        const fewer = { lines: [{ lineId, quantity: quantity("3") }] };
        const cheaper = {
          lines: [{ lineId, unitPrice: Option.some(money("9")), priceReason: "Haggled" }],
        };
        expect(yield* refusalOf(orders.amend(id, fewer))).toBe("sales.credit-first");
        expect(yield* refusalOf(orders.amend(id, cheaper))).toBe("sales.line-invoiced");
        expect(yield* refusalOf(orders.cancel(id))).toBe("sales.credit-first");
        const credit = (reference: string, amount: string, price: string) => ({
          reference,
          charges: [{ lineId, quantity: decimal(amount), amount: money(price) }],
        });
        expect(yield* refusalOf(invoicing.recordCredited(id, credit("CN-1", "1", "41")))).toBe(
          "sales.credit-too-large",
        );
        yield* invoicing.recordCredited(id, credit("CN-1", "1", "10"));
        const once = yield* invoicing.recordCredited(id, credit("CN-1", "1", "10"));
        expect(once.credits).toHaveLength(1);
        const amended = yield* orders.amend(id, fewer);
        expect(amountOf(amended.totals.total)).toBe("30");
        expect(yield* invoicing.invoiceable(id)).toEqual([]);
      }));

    test("follows what other modules say they shipped, each time once", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const order = yield* newOrder([lineFor(mug, "3")], customerId);
        const { id } = order;
        const subscriber = yield* SalesSubscriber.recordFulfilment(
          "test.record-shipments",
          [Shipped],
          ({ payload: { orderId, lines } }) => [
            {
              orderId,
              movements: Array.map(lines, (line) => ({ ...line, kind: "shipped" as const })),
            },
          ],
        );
        yield* UnitOfWork.transaction(
          EventRecorder.record(
            Shipped.of({
              aggregate: { kind: "Shipment", id: "S-1", version: 1 },
              payload: {
                orderId: id,
                lines: [{ lineId: at(order, 0).id, quantity: decimal("2") }],
              },
            }),
          ),
        );
        const event = yield* Effect.fromOption(Array.head(yield* handleAll(subscriber)));
        yield* subscriber.handle(event);
        const shipped = yield* orders.get(id);
        expect([
          shipped.status,
          BigDecimal.format(SalesOrder.progressOf(at(shipped, 0), "shipped")),
        ]).toEqual(["in-fulfilment", "2"]);
      }));

    test("shows what finance says was paid, and depends on nothing of it", () =>
      Effect.gen(function* () {
        const orders = yield* SalesOrders.SalesOrders;
        const { customerId, mug } = yield* newShop();
        const { id, status } = yield* newOrder([lineFor(mug)], customerId);
        const paid = yield* orders.recordPayment(id, "partially-paid");
        expect([paid.paymentStatus, paid.status]).toEqual([Option.some("partially-paid"), status]);
      }));
  });
