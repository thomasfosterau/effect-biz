import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Invoicing from "../../src/sales/Invoicing.ts";
import * as Quotations from "../../src/sales/Quotations.ts";
import * as SalesDocuments from "../../src/sales/SalesDocuments.ts";
import * as SalesOrders from "../../src/sales/SalesOrders.ts";
import * as SalesReports from "../../src/sales/SalesReports.ts";
import * as SalesReturns from "../../src/sales/SalesReturns.ts";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";

const catalogues = [
  Quotations.actions,
  SalesOrders.actions,
  Invoicing.actions,
  SalesReturns.actions,
  SalesReports.actions,
];

/** Ana does everything; Kim everything but set a price; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
      Auth.Policy.permit({
        id: "kim-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "kim")),
      }),
      ...[
        Quotations.actions.action("override-price"),
        SalesOrders.actions.action("override-price"),
      ].map((id) =>
        Auth.Policy.forbid({
          id: `kim-may-not-${id}`,
          principal: Auth.Policy.eq(Auth.Entity.ref("User", "kim")),
          action: Auth.Policy.eq(Auth.Entity.ref("Action", id)),
        }),
      ),
    ],
    model: Authorization.model({ principals: ["User"], catalogues }),
  }),
);

/** What prints a document reads it first, so that nobody prints what they may not read. */
const documents = Layer.effect(
  SalesDocuments.SalesDocuments,
  Effect.gen(function* () {
    const quotations = yield* Quotations.Quotations;
    const orders = yield* SalesOrders.SalesOrders;
    const standIn = yield* implementationOf<SalesDocuments.Service>("SalesDocuments");

    return {
      quotation: (id, options) =>
        Effect.andThen(quotations.get(id), standIn.quotation(id, options)),
      order: (id, options) => Effect.andThen(orders.get(id), standIn.order(id, options)),
    };
  }),
);

const provided = Layer.mergeAll(
  Layer.effect(
    Quotations.Quotations,
    Effect.flatMap(
      implementationOf<Quotations.Implementation>("Quotations", ["expireDue"]),
      Quotations.make,
    ),
  ),
  Layer.effect(
    SalesOrders.SalesOrders,
    Effect.flatMap(implementationOf<SalesOrders.Implementation>("SalesOrders"), SalesOrders.make),
  ),
  Layer.effect(
    Invoicing.Invoicing,
    Effect.flatMap(implementationOf<Invoicing.Implementation>("Invoicing"), Invoicing.make),
  ),
  SalesReports.layer.pipe(
    Layer.provide(
      Layer.effect(
        SalesReports.SalesReportStore,
        Effect.map(
          implementationOf<SalesReports.SalesReportStore["Service"]["bookings"]>("Bookings"),
          (bookings) => ({ bookings }),
        ),
      ),
    ),
  ),
  Layer.effect(
    SalesReturns.SalesReturns,
    Effect.flatMap(
      implementationOf<SalesReturns.Implementation>("SalesReturns"),
      SalesReturns.make,
    ),
  ),
);

const services = documents.pipe(
  Layer.provideMerge(provided),
  Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)),
);

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("sales over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "quotations.quotation.accept": "Quotations.accept",
          "quotations.quotation.add-line": "Quotations.addLine",
          "quotations.quotation.archive": "Quotations.archive",
          "quotations.quotation.create": "Quotations.create",
          "quotations.quotation.decline": "Quotations.decline",
          "quotations.quotation.expire-due": "Quotations.expireDue",
          "quotations.quotation.get": "Quotations.get",
          "quotations.quotation.list": "Quotations.find",
          "quotations.quotation.remove-line": "Quotations.removeLine",
          "quotations.quotation.reprice": "Quotations.reprice",
          "quotations.quotation.restore": "Quotations.restore",
          "quotations.quotation.revise": "Quotations.revise",
          "quotations.quotation.send": "Quotations.send",
          "quotations.quotation.update": "Quotations.update",
          "quotations.quotation.update-line": "Quotations.updateLine",
          "sales-documents.quotation.document": "Quotations.get, SalesDocuments.quotation",
          "sales-documents.sales-order.document": "SalesOrders.get, SalesDocuments.order",
          "sales-invoicing.invoicing.complete-milestone": "Invoicing.completeMilestone",
          "sales-invoicing.invoicing.invoiceable": "Invoicing.invoiceable",
          "sales-invoicing.invoicing.record-credited": "Invoicing.recordCredited",
          "sales-invoicing.invoicing.record-invoiced": "Invoicing.recordInvoiced",
          "sales-invoicing.invoicing.request": "Invoicing.request",
          "sales-invoicing.invoicing.withdraw": "Invoicing.withdraw",
          "sales-orders.sales-order.add-line": "SalesOrders.addLine",
          "sales-orders.sales-order.amend": "SalesOrders.amend",
          "sales-orders.sales-order.archive": "SalesOrders.archive",
          "sales-orders.sales-order.book": "SalesOrders.orderBook",
          "sales-orders.sales-order.cancel": "SalesOrders.cancel",
          "sales-orders.sales-order.carry-over": "SalesOrders.carryOver",
          "sales-orders.sales-order.close": "SalesOrders.close",
          "sales-orders.sales-order.confirm": "SalesOrders.confirm",
          "sales-orders.sales-order.create": "SalesOrders.create",
          "sales-orders.sales-order.create-from-quotation": "SalesOrders.createFromQuotation",
          "sales-orders.sales-order.deliver": "SalesOrders.deliver",
          "sales-orders.sales-order.get": "SalesOrders.get",
          "sales-orders.sales-order.list": "SalesOrders.find",
          "sales-orders.sales-order.place-hold": "SalesOrders.placeHold",
          "sales-orders.sales-order.record-fulfilment": "SalesOrders.recordFulfilment",
          "sales-orders.sales-order.record-payment": "SalesOrders.recordPayment",
          "sales-orders.sales-order.release-hold": "SalesOrders.releaseHold",
          "sales-orders.sales-order.remove-line": "SalesOrders.removeLine",
          "sales-orders.sales-order.reopen": "SalesOrders.reopen",
          "sales-orders.sales-order.reprice": "SalesOrders.reprice",
          "sales-orders.sales-order.restore": "SalesOrders.restore",
          "sales-orders.sales-order.update": "SalesOrders.update",
          "sales-orders.sales-order.update-line": "SalesOrders.updateLine",
          "sales-reports.bookings.query": "Bookings.rows",
          "sales-returns.sales-return.approve": "SalesReturns.approve",
          "sales-returns.sales-return.complete": "SalesReturns.complete",
          "sales-returns.sales-return.get": "SalesReturns.get",
          "sales-returns.sales-return.list": "SalesReturns.find",
          "sales-returns.sales-return.receive": "SalesReturns.receive",
          "sales-returns.sales-return.reject": "SalesReturns.reject",
          "sales-returns.sales-return.request": "SalesReturns.request",
        }
      `);
      const others = Record.filter(http, (outcome, name) => outcome !== rpc[name]);
      // A line's document allows both a variant and a description, which its command does not.
      const refused = ": ValidationError: Give a variant or a description, and not both";
      expect(Record.map(others, (outcome) => outcome.split("\n")[0])).toEqual({
        "quotations.quotation.add-line": refused,
        "sales-orders.sales-order.add-line": refused,
      });
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );
});
