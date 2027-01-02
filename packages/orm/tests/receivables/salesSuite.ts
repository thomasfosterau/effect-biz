import { layer } from "@effect/vitest";
import * as InvoicesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import * as SalesLink from "@thomasfosterau/effect-biz/receivables/SalesLink";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import { money } from "../../../core/tests/catalogue/fixtures.ts";
import type { On } from "../databases.ts";
import { withTax } from "../invoicing/fixtures.ts";
import {
  at,
  decimal,
  handleAll,
  Host,
  hoursOf,
  lineFor,
  newCustomer,
  newOrder,
  newShop,
  ship,
  takeEvents,
} from "../sales/fixtures.ts";
import { follow, inCompany, received, servicesWithSales, tell } from "./fixtures.ts";

const handleWith = <E, R>(subscriber: Effect.Effect<Subscriber.Subscriber, E, R>) =>
  Effect.flatMap(subscriber, handleAll);

/** Has every module hear of what the others did, and the order of what was paid. */
const relay = Effect.all(
  [
    handleWith(InvoicesLink.raiseInvoices),
    handleWith(InvoicesLink.issueInvoices),
    handleWith(InvoicesLink.reportInvoices),
    handleWith(InvoicesLink.creditReturns),
    handleWith(InvoicesLink.issueCreditNotes),
    follow,
    tell,
    handleWith(SalesLink.reportPayments),
  ],
  { concurrency: 1, discard: true },
);

const paymentOf = ({ id }: Pick<SalesOrder.SalesOrder, "id">) =>
  Effect.map(
    SalesOrders.SalesOrders.use((orders) => orders.get(id)),
    ({ paymentStatus }) => Option.getOrElse(paymentStatus, () => "nothing said"),
  );

/** What a customer pays, for what they have owed the longest. */
const pay = ({ billTo }: SalesOrder.SalesOrder, amount: string) =>
  received(billTo.partyId, money(amount), { allocatedTo: "earliest-due" });

/** What orders say of being paid, on one database. */
export const salesLinkSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesWithSales(database), { buildPerTest: true })(
    `what of sales orders is paid, ${name}`,
    (it) => {
      it.effect("is some, then all once the rest is invoiced too, and not when it bounces", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* withTax();
          const customerId = yield* newCustomer("Buyer Pty Ltd");
          const order = yield* newOrder([hoursOf("10")], customerId, { invoicing: "manual" });
          const ask = (hours: string) =>
            Invoicing.Invoicing.use((sales) =>
              sales.request(order.id, [{ lineId: at(order, 0).id, quantity: decimal(hours) }]),
            );
          yield* relay;
          expect(yield* paymentOf(order)).toBe("nothing said");

          // 418 for four hours, and 627 for the rest.
          yield* ask("4");
          yield* relay;
          expect(yield* paymentOf(order)).toBe("unpaid");
          yield* pay(order, "100");
          yield* relay;
          expect(yield* paymentOf(order)).toBe("partially-paid");
          yield* pay(order, "318");
          yield* relay;
          expect(yield* paymentOf(order)).toBe("partially-paid");

          yield* ask("6");
          yield* relay;
          const last = yield* pay(order, "627");
          yield* relay;
          expect(yield* paymentOf(order)).toBe("paid");
          // It is told only what it does not say already.
          const said = yield* takeEvents({ Recorded: SalesOrderEvent.PaymentRecorded });
          expect(said).toHaveLength(3);

          yield* CustomerPayments.CustomerPayments.use((payments) => payments.void(last.id));
          yield* relay;
          expect(yield* paymentOf(order)).toBe("partially-paid");
        }).pipe(inCompany),
      );

      it.effect("leaves out what came back, which was credited and never paid", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* withTax();
          yield* Effect.flatMap(Host, ({ approval }) => Ref.set(approval, "approved"));
          const { customerId, mug } = yield* newShop();
          const returns = yield* SalesReturns.SalesReturns;
          const shipped = Effect.fnUntraced(function* (amount: string) {
            const order = yield* newOrder([lineFor(mug, amount)], customerId, {
              invoicing: "on-shipment",
            });
            yield* SalesOrders.SalesOrders.use((orders) =>
              orders.recordFulfilment(order.id, [ship(at(order, 0), amount)]),
            );
            yield* Invoicing.Invoicing.use((sales) => sales.request(order.id));

            return order;
          });
          const sendBack = Effect.fnUntraced(function* (
            order: SalesOrder.SalesOrder,
            amount: string,
          ) {
            const quantity = decimal(amount);
            const { id, lines } = yield* returns.request({
              orderId: order.id,
              lines: [
                { lineId: at(order, 0).id, quantity, reason: "damaged", disposition: "scrap" },
              ],
            });
            yield* returns.approve(id);
            yield* returns.receive(id, { lines: lines.map((line) => ({ id: line.id, quantity })) });
            yield* returns.complete(id);
          });

          const some = yield* shipped("3");
          yield* relay;
          yield* sendBack(some, "1");
          yield* relay;
          expect(yield* paymentOf(some)).toBe("unpaid");
          yield* pay(some, "22");
          yield* relay;
          expect(yield* paymentOf(some)).toBe("paid");

          const all = yield* shipped("1");
          yield* relay;
          yield* sendBack(all, "1");
          yield* relay;
          expect(yield* paymentOf(all)).toBe("unpaid");
        }).pipe(inCompany),
      );
    },
  );
