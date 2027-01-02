import { layer } from "@effect/vitest";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as SalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import { money, show } from "../../../core/tests/catalogue/fixtures.ts";
import {
  asLee,
  at,
  decimal,
  handleAll,
  hoursOf,
  newCustomer,
  newOrder,
} from "../sales/fixtures.ts";
import type { On } from "../databases.ts";
import { inCompany, refusalOf, servicesWithSales, withTax, workFor } from "./fixtures.ts";

const dimensions = {
  project: DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-0000000000a1"),
};

/** What an order says of each request: where it is, and by what reference. */
const requestsOf = ({ invoiceRequests }: SalesOrder.SalesOrder) =>
  Array.map(invoiceRequests, ({ status, reference }) => [status, Option.getOrNull(reference)]);

const getOrder = (id: SalesOrder.SalesOrderId) =>
  SalesOrders.SalesOrders.use((orders) => orders.get(id));

/** The invoices for an order, archived ones too. */
const invoicesFor = (id: SalesOrder.SalesOrderId) =>
  Effect.map(
    Invoices.Invoices.use((invoices) => invoices.find({ sourceIds: [id], archived: "include" })),
    ({ items }) => items,
  );

const only = <A>(items: ReadonlyArray<A>): A =>
  items.length === 1 && items[0] !== undefined
    ? items[0]
    : expect.unreachable(`There are ${items.length}`);

const handleWith = <E, R>(subscriber: Effect.Effect<Subscriber.Subscriber, E, R>) =>
  Effect.flatMap(subscriber, handleAll);

/** An order for ten hours that is invoiced when staff ask for it. */
const ordered = (customerId: Party.PartyId, input: Partial<SalesOrder.CreateInput> = {}) =>
  newOrder([{ ...hoursOf("10"), dimensions }], customerId, { invoicing: "manual", ...input });

/** Asks for some hours of an order, or for the rest. */
const ask = (order: SalesOrder.SalesOrder, hours?: string) =>
  Invoicing.Invoicing.use((sales) =>
    sales.request(
      order.id,
      hours === undefined ? undefined : [{ lineId: at(order, 0).id, quantity: decimal(hours) }],
    ),
  );

const amountsOf = ({ lines, total }: Invoice.Invoice) => [
  ...Array.map(lines, ({ amount }) => show(amount)),
  show(total),
];

/** What comes of sales' requests for invoices, on one database. */
export const salesLinkSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesWithSales(database), { buildPerTest: true })(
    `invoices for sales orders, ${name}`,
    (it) => {
      it.effect("drafts one for each request, issues it and tells the order its number", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* withTax();
          const customerId = yield* newCustomer("Buyer Pty Ltd");
          const billToId = yield* newCustomer("Payer Pty Ltd");
          const order = yield* ordered(customerId, { billToId, customerReference: "PO 7" });
          yield* ask(order, "4");
          yield* ask(order);
          yield* handleWith(SalesLink.raiseInvoices);

          const [first, second] = yield* invoicesFor(order.id);
          const drafted = Array.fromNullishOr(first);
          expect(Array.map(drafted, amountsOf)).toEqual([["380 AUD", "418 AUD"]]);
          expect(first).toMatchObject({
            status: "draft",
            customerId: billToId,
            customerReference: Option.some("PO 7"),
            lines: [
              {
                description: "Installation",
                taxCategory: Option.some("gst"),
                dimensions,
                source: Option.some({
                  document: { entityKind: "SalesOrder", entityId: order.id },
                  lineId: at(order, 0).id,
                }),
              },
            ],
          });
          expect(Array.map(Array.fromNullishOr(second), amountsOf)).toEqual([
            ["570 AUD", "627 AUD"],
          ]);
          // Nothing is told until they are issued.
          yield* handleWith(SalesLink.reportInvoices);
          expect(requestsOf(yield* getOrder(order.id))).toEqual([
            ["requested", null],
            ["requested", null],
          ]);

          yield* handleWith(SalesLink.issueInvoices);
          yield* handleWith(SalesLink.reportInvoices);
          expect(requestsOf(yield* getOrder(order.id))).toEqual([
            ["invoiced", "INV-0001"],
            ["invoiced", "INV-0002"],
          ]);
        }).pipe(inCompany),
      );

      it.effect("raises one invoice however often a request is delivered", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* withTax();
          const order = yield* ordered(yield* newCustomer("Buyer Pty Ltd"));
          yield* ask(order);
          const raise = yield* SalesLink.raiseInvoices;
          const requests = yield* handleAll(raise);
          // The inbox stops the same delivery, and the request's key any other.
          yield* Effect.forEach(requests, raise.handle, { concurrency: 1 });
          const resent = { ...raise, name: "test.raise-again" };
          yield* handleAll(resent);
          const invoice = only(yield* invoicesFor(order.id));
          const key = yield* Effect.fromOption(invoice.requestKey);
          const again = Invoices.Invoices.use((invoices) =>
            invoices.create({
              customerId: invoice.customerId,
              lines: [workFor("1")],
              requestKey: key,
            }),
          );
          expect(yield* refusalOf(again)).toBe("invoicing.already-raised");
          const found = yield* Invoices.Invoices.use((invoices) =>
            invoices.find({ requestKeys: [key] }),
          );
          expect(only(found.items).id).toBe(invoice.id);

          // Nor does it raise one where staff did so by the same key.
          const other = yield* ordered(invoice.customerId);
          const request = only((yield* ask(other)).invoiceRequests);
          const requestKey = Document.RequestKey.make(`sales.order/${other.id}/${request.id}`);
          yield* Invoices.Invoices.use((invoices) =>
            invoices.create({ customerId: invoice.customerId, requestKey }),
          );
          yield* handleAll(raise);
          expect(yield* invoicesFor(other.id)).toEqual([]);
        }).pipe(inCompany),
      );

      it.effect("archives the draft of a request that is withdrawn, for good", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* withTax();
          const sales = yield* Invoicing.Invoicing;
          const order = yield* ordered(yield* newCustomer("Buyer Pty Ltd"));
          const { invoiceRequests } = yield* ask(order);
          yield* handleWith(SalesLink.raiseInvoices);
          yield* sales.withdraw(order.id, only(invoiceRequests).id);
          yield* handleWith(SalesLink.raiseInvoices);
          yield* handleWith(SalesLink.issueInvoices);
          yield* handleWith(SalesLink.reportInvoices);

          const draft = only(yield* invoicesFor(order.id));
          expect([draft.status, Option.isSome(draft.audit.archivedAt)]).toEqual(["draft", true]);
          const restore = Invoices.Invoices.use((invoices) => invoices.restore(draft.id));
          expect(yield* refusalOf(restore)).toBe("invoicing.request-closed");

          // One that is withdrawn before anybody hears of it has none.
          const again = yield* ask(order);
          yield* Effect.forEach(
            Array.takeRight(again.invoiceRequests, 1),
            ({ id }) => sales.withdraw(order.id, id),
            { concurrency: 1 },
          );
          yield* handleWith(SalesLink.raiseInvoices);
          expect(yield* invoicesFor(order.id)).toHaveLength(1);
        }).pipe(inCompany),
      );

      it.effect("lets the order ask again once a draft is archived or an invoice voided", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* withTax();
          const invoices = yield* Invoices.Invoices;
          const order = yield* ordered(yield* newCustomer("Buyer Pty Ltd"));
          yield* ask(order);
          yield* handleWith(SalesLink.raiseInvoices);
          yield* invoices.archive(only(yield* invoicesFor(order.id)).id);
          yield* handleWith(SalesLink.reportInvoices);
          expect(requestsOf(yield* getOrder(order.id))).toEqual([["withdrawn", null]]);

          yield* ask(order);
          yield* handleWith(SalesLink.raiseInvoices);
          yield* handleWith(SalesLink.issueInvoices);
          yield* handleWith(SalesLink.reportInvoices);
          expect(yield* refusalOf(ask(order))).toBe("sales.nothing-to-invoice");
          const { items } = yield* invoices.find({ numbers: ["INV-0001"] });
          const issued = only(items);
          // A return's credit took two hours off it already, which the void does not do again.
          const lineId = at(order, 0).id;
          yield* Invoicing.Invoicing.use((sales) =>
            sales.recordCredited(order.id, {
              reference: "RMA 1",
              charges: [{ lineId, quantity: decimal("2"), amount: money("190") }],
            }),
          );
          yield* invoices.void(issued.id);
          yield* handleWith(SalesLink.reportInvoices);
          const told = yield* getOrder(order.id);
          expect(
            Array.map(told.credits, ({ reference, charges }) => [
              reference,
              ...Array.map(charges, ({ amount }) => show(amount)),
            ]),
          ).toEqual([
            ["RMA 1", "190 AUD"],
            [issued.id, "760 AUD"],
          ]);
          // A voided invoice that is put away changes nothing more.
          yield* invoices.archive(issued.id);
          yield* handleWith(SalesLink.reportInvoices);
          expect((yield* getOrder(order.id)).credits).toHaveLength(2);
          const { invoiceRequests } = yield* ask(order);
          expect(
            Array.map(
              Array.flatMap(Array.takeRight(invoiceRequests, 1), (each) => each.charges),
              (each) => show(each.amount),
            ),
          ).toEqual(["950 AUD"]);
        }).pipe(inCompany),
      );

      it.effect(
        "withdraws the request for an invoice that is voided before the order hears of it",
        (ctx) =>
          Effect.gen(function* () {
            yield* guard(ctx);
            yield* withTax();
            const order = yield* ordered(yield* newCustomer("Buyer Pty Ltd"));
            yield* ask(order);
            yield* handleWith(SalesLink.raiseInvoices);
            yield* handleWith(SalesLink.issueInvoices);
            const { id } = only(yield* invoicesFor(order.id));
            yield* Invoices.Invoices.use((invoices) => invoices.void(id));
            yield* handleWith(SalesLink.reportInvoices);
            const told = yield* getOrder(order.id);
            expect([requestsOf(told), told.credits]).toEqual([[["withdrawn", null]], []]);
          }).pipe(inCompany),
      );

      it.effect("leaves a draft that can't be issued for staff, and other invoices alone", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const invoices = yield* Invoices.Invoices;
          const customerId = yield* newCustomer("Buyer Pty Ltd");
          const own = yield* invoices.create({ customerId, lines: [workFor("5")] });
          const order = yield* ordered(customerId);
          yield* ask(order);
          yield* handleWith(SalesLink.raiseInvoices);
          // The company has no tax code yet.
          const error = yield* Effect.flip(handleWith(SalesLink.issueInvoices));
          expect(error).toMatchObject({ tag: "BusinessRuleViolation" });
          const { id } = only(yield* invoicesFor(order.id));
          yield* withTax();
          yield* invoices.issue(id);
          yield* handleWith(SalesLink.reportInvoices);
          expect(requestsOf(yield* getOrder(order.id))).toEqual([["invoiced", "INV-0001"]]);
          expect((yield* invoices.get(own.id)).status).toBe("draft");
        }).pipe(inCompany),
      );

      it.effect("takes the raise action to answer a request", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const customerId = yield* newCustomer("Buyer Pty Ltd");
          const requestKey = Document.RequestKey.make("sales.order/1/2");
          const invoices = yield* Invoices.Invoices;
          const raised = invoices.create({ customerId, requestKey }).pipe(asLee);
          expect(yield* Effect.flip(raised)).toBeInstanceOf(BizError.Forbidden);
          expect((yield* invoices.create({ customerId }).pipe(asLee)).status).toBe("draft");
        }).pipe(inCompany),
      );

      it.effect(
        "bills a milestone's share by its amount, with the tax that prices include",
        (ctx) =>
          Effect.gen(function* () {
            yield* guard(ctx);
            yield* withTax();
            const sales = yield* Invoicing.Invoicing;
            const order = yield* newOrder([hoursOf("10")], yield* newCustomer("Buyer Pty Ltd"), {
              invoicing: "milestone",
              isTaxInclusive: true,
              milestones: [
                { name: "Start", weight: decimal("40") },
                { name: "End", weight: decimal("60") },
              ],
            });
            const start = yield* Effect.fromOption(Array.head(order.milestones));
            yield* sales.completeMilestone(order.id, start.id);
            yield* ask(order);
            yield* handleWith(SalesLink.raiseInvoices);
            const invoice = only(yield* invoicesFor(order.id));
            expect(amountsOf(invoice)).toEqual(["380 AUD", "380 AUD"]);
            expect(Array.map(invoice.lines, ({ quantity }) => Option.isNone(quantity))).toEqual([
              true,
            ]);
          }).pipe(inCompany),
      );
    },
  );
