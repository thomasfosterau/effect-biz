import { layer } from "@effect/vitest";
import type * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as SalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import type * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import { expect } from "vite-plus/test";
import { show } from "../../../core/tests/catalogue/fixtures.ts";
import type { On } from "../databases.ts";
import {
  at,
  decimal,
  handleAll,
  Host,
  lineFor,
  newOrder,
  newShop,
  ship,
} from "../sales/fixtures.ts";
import { creditedFor, inCompany, servicesWithSales, withTax } from "./fixtures.ts";

const handleWith = <E, R>(subscriber: Effect.Effect<Subscriber.Subscriber, E, R>) =>
  Effect.flatMap(subscriber, handleAll);

/** Has what sales asks for invoiced. */
const invoiceAll = Effect.forEach(
  [SalesLink.raiseInvoices, SalesLink.issueInvoices, SalesLink.reportInvoices],
  (subscriber) => handleWith(subscriber),
  { concurrency: 1, discard: true },
);

/** An order for mugs at ten dollars, which is invoiced when staff ask. */
const sold = Effect.fnUntraced(function* (amount: string) {
  yield* withTax();
  const { customerId, mug } = yield* newShop();
  return yield* newOrder([lineFor(mug, amount)], customerId, { invoicing: "on-shipment" });
});

/** Ships some of an order, and asks for its invoice. */
const shipping = Effect.fnUntraced(function* (order: SalesOrder.SalesOrder, amount: string) {
  yield* SalesOrders.SalesOrders.use((orders) =>
    orders.recordFulfilment(order.id, [ship(at(order, 0), amount)]),
  );
  yield* Invoicing.Invoicing.use((sales) => sales.request(order.id));
});

/** Has some of an order come back, as so many of each disposition, and completes the return. */
const returned = Effect.fnUntraced(function* (
  order: SalesOrder.SalesOrder,
  back: ReadonlyArray<readonly [string, SalesReturn.Disposition]>,
) {
  const returns = yield* SalesReturns.SalesReturns;
  yield* Effect.flatMap(Host, ({ approval }) => Ref.set(approval, "approved"));
  const { id } = yield* returns.request({
    orderId: order.id,
    lines: Array.map(back, ([amount, disposition]) => ({
      lineId: at(order, 0).id,
      quantity: decimal(amount),
      reason: "damaged",
      disposition,
    })),
  });
  const { lines } = yield* returns.approve(id);
  yield* returns.receive(id, {
    lines: Array.map(lines, ({ id: lineId, quantity }) => ({
      id: lineId,
      quantity: quantity.amount,
    })),
  });

  return yield* returns.complete(id);
});

/** What the credit notes for an order credit, by the invoice's number: how many, for how much, and with the tax. */
const creditedOf = Effect.fnUntraced(function* (order: SalesOrder.SalesOrder) {
  const { items } = yield* CreditNotes.CreditNotes.use((notes) =>
    notes.find({ sourceIds: [order.id] }),
  );
  const rowsOf = ({ invoiceNumber, status, lines, total }: CreditNote.CreditNote) => [
    invoiceNumber,
    status,
    ...Array.map(lines, ({ quantity, amount }) => [
      Option.getOrNull(Option.map(quantity, (each) => BigDecimal.format(each.amount))),
      show(amount),
    ]),
    show(total),
  ];

  return Array.map(
    Array.sortWith(items, ({ invoiceNumber }) => String(invoiceNumber), Order.String),
    rowsOf,
  );
});

/** What comes of sales' requests for credit, on one database. */
export const returnsLinkSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesWithSales(database), { buildPerTest: true })(
    `credit notes for returns, ${name}`,
    (it) => {
      it.effect("credit what came back less the fee, once, and are issued", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const order = yield* sold("3");
          yield* shipping(order, "3");
          yield* invoiceAll;
          // The fee of 10% is kept of what is restocked alone.
          yield* returned(order, [
            ["1", "restock"],
            ["1", "scrap"],
          ]);
          const credit = yield* SalesLink.creditReturns;
          yield* handleAll(credit);
          yield* handleAll({ ...credit, name: "test.credit-again" });
          expect(yield* creditedOf(order)).toEqual([
            ["INV-0001", "draft", ["2", "19 AUD"], "20.9 AUD"],
          ]);

          yield* handleWith(SalesLink.issueCreditNotes);
          expect(yield* creditedOf(order)).toEqual([
            ["INV-0001", "issued", ["2", "19 AUD"], "20.9 AUD"],
          ]);
          // The order counted the return itself, so nothing more is told of it.
          const { credits } = yield* SalesOrders.SalesOrders.use((orders) => orders.get(order.id));
          expect(credits).toHaveLength(1);
        }).pipe(inCompany),
      );

      it.effect("are spread over the invoices, and leave the fee of an earlier return", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const order = yield* sold("4");
          yield* shipping(order, "1");
          yield* shipping(order, "2");
          yield* shipping(order, "1");
          yield* invoiceAll;
          yield* returned(order, [["2", "restock"]]);
          yield* handleWith(SalesLink.creditReturns);
          yield* handleWith(SalesLink.issueCreditNotes);
          expect(yield* creditedOf(order)).toEqual([
            ["INV-0001", "issued", ["1", "9 AUD"], "9.9 AUD"],
            ["INV-0002", "issued", ["1", "9 AUD"], "9.9 AUD"],
          ]);

          yield* returned(order, [["2", "scrap"]]);
          yield* handleWith(SalesLink.creditReturns);
          yield* handleWith(SalesLink.issueCreditNotes);
          expect(yield* creditedOf(order)).toEqual(
            expect.arrayContaining([
              ["INV-0002", "issued", ["1", "10 AUD"], "11 AUD"],
              ["INV-0003", "issued", ["1", "10 AUD"], "11 AUD"],
            ]),
          );
          expect(yield* creditedOf(order)).toHaveLength(4);
        }).pipe(inCompany),
      );

      it.effect("wait for an invoice that is not issued yet", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const order = yield* sold("3");
          yield* shipping(order, "3");
          yield* handleWith(SalesLink.raiseInvoices);
          yield* returned(order, [["1", "scrap"]]);
          yield* returned(order, [["1", "restock"]]);
          yield* handleWith(SalesLink.creditReturns);
          expect(yield* creditedOf(order)).toEqual([]);

          yield* handleWith(SalesLink.issueInvoices);
          yield* handleWith(SalesLink.creditReturns);
          yield* handleWith(SalesLink.issueCreditNotes);
          const credited = yield* creditedOf(order);
          expect(credited).toHaveLength(2);
          expect(credited).toEqual(
            expect.arrayContaining([
              ["INV-0001", "issued", ["1", "10 AUD"], "11 AUD"],
              ["INV-0001", "issued", ["1", "9 AUD"], "9.9 AUD"],
            ]),
          );
        }).pipe(inCompany),
      );

      it.effect("are left to staff where no invoice has enough left", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const order = yield* sold("2");
          yield* shipping(order, "2");
          yield* invoiceAll;
          const { items } = yield* Invoices.Invoices.use((invoices) =>
            invoices.find({ sourceIds: [order.id] }),
          );
          yield* Effect.forEach(items, ({ id }) => creditedFor(id), { concurrency: 1 });
          yield* returned(order, [["1", "scrap"]]);
          const failed = yield* Effect.flip(handleWith(SalesLink.creditReturns));
          expect(failed).toMatchObject({ tag: "BusinessRuleViolation" });
          // Staff's own credit note is not theirs to issue, nor is there another.
          yield* handleWith(SalesLink.issueCreditNotes);
          expect(yield* creditedOf(order)).toHaveLength(1);
        }).pipe(inCompany),
      );
    },
  );
