import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as PurchaseOrderDocuments from "../../src/purchasing/PurchaseOrderDocuments.ts";
import * as PurchaseOrders from "../../src/purchasing/PurchaseOrders.ts";
import * as PurchaseRequisitions from "../../src/purchasing/PurchaseRequisitions.ts";
import * as PurchaseReturns from "../../src/purchasing/PurchaseReturns.ts";
import * as Receiving from "../../src/purchasing/Receiving.ts";
import * as Replenishment from "../../src/purchasing/Replenishment.ts";
import * as RequestsForQuotation from "../../src/purchasing/RequestsForQuotation.ts";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { PurchasingRpcs } from "../../src/purchasing/Client.ts";
import { clients, HostApi, hostOver, signIn, user } from "./Api.fixtures.ts";

const catalogues = [
  PurchaseOrders.actions,
  PurchaseRequisitions.actions,
  PurchaseReturns.actions,
  Receiving.actions,
  Replenishment.actions,
  RequestsForQuotation.actions,
];

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues }),
  }),
);

/** What prints an order reads it first, so that nobody prints what they may not read. */
const documents = Layer.effect(
  PurchaseOrderDocuments.PurchaseOrderDocuments,
  Effect.gen(function* () {
    const orders = yield* PurchaseOrders.PurchaseOrders;
    const standIn =
      yield* implementationOf<PurchaseOrderDocuments.Service>("PurchaseOrderDocuments");

    return { get: (id, options) => Effect.andThen(orders.get(id), standIn.get(id, options)) };
  }),
);

const services = documents.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.effect(
        PurchaseOrders.PurchaseOrders,
        Effect.flatMap(
          implementationOf<PurchaseOrders.Implementation>("PurchaseOrders"),
          PurchaseOrders.make,
        ),
      ),
      Layer.effect(
        PurchaseRequisitions.PurchaseRequisitions,
        Effect.flatMap(
          implementationOf<PurchaseRequisitions.Implementation>("PurchaseRequisitions"),
          PurchaseRequisitions.make,
        ),
      ),
      Layer.effect(
        PurchaseReturns.PurchaseReturns,
        Effect.flatMap(
          implementationOf<PurchaseReturns.Implementation>("PurchaseReturns"),
          PurchaseReturns.make,
        ),
      ),
      Layer.effect(
        Receiving.Receiving,
        Effect.flatMap(implementationOf<Receiving.Implementation>("Receiving"), Receiving.make),
      ),
      Layer.effect(
        Replenishment.Replenishment,
        Effect.flatMap(
          implementationOf<Replenishment.Implementation>("Replenishment"),
          Replenishment.make,
        ),
      ),
      Layer.effect(
        RequestsForQuotation.RequestsForQuotation,
        Effect.flatMap(
          implementationOf<RequestsForQuotation.Implementation>("RequestsForQuotation"),
          RequestsForQuotation.make,
        ),
      ),
    ),
  ),
  Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)),
);

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs: PurchasingRpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("purchasing over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "purchase-order-documents.purchase-order.document": "PurchaseOrders.get, PurchaseOrderDocuments.get",
          "purchase-orders.purchase-order.add-line": "PurchaseOrders.addLine",
          "purchase-orders.purchase-order.amend": "PurchaseOrders.amend",
          "purchase-orders.purchase-order.archive": "PurchaseOrders.archive",
          "purchase-orders.purchase-order.cancel": "PurchaseOrders.cancel",
          "purchase-orders.purchase-order.close": "PurchaseOrders.close",
          "purchase-orders.purchase-order.create": "PurchaseOrders.create",
          "purchase-orders.purchase-order.create-from-requisition": "PurchaseOrders.createFromRequisition",
          "purchase-orders.purchase-order.get": "PurchaseOrders.get",
          "purchase-orders.purchase-order.list": "PurchaseOrders.find",
          "purchase-orders.purchase-order.remove-line": "PurchaseOrders.removeLine",
          "purchase-orders.purchase-order.reopen": "PurchaseOrders.reopen",
          "purchase-orders.purchase-order.restore": "PurchaseOrders.restore",
          "purchase-orders.purchase-order.revise": "PurchaseOrders.revise",
          "purchase-orders.purchase-order.send": "PurchaseOrders.send",
          "purchase-orders.purchase-order.submit": "PurchaseOrders.submit",
          "purchase-orders.purchase-order.update": "PurchaseOrders.update",
          "purchase-orders.purchase-order.update-line": "PurchaseOrders.updateLine",
          "purchase-receiving.receiving.confirm-shipment": "Receiving.confirmShipment",
          "purchase-receiving.receiving.inspect": "Receiving.inspect",
          "purchase-receiving.receiving.match-data": "Receiving.matchData",
          "purchase-receiving.receiving.receive": "Receiving.receive",
          "purchase-receiving.receiving.received-not-billed": "Receiving.receivedNotBilled",
          "purchase-receiving.receiving.record-bill": "Receiving.recordBill",
          "purchase-requisitions.purchase-requisition.add-line": "PurchaseRequisitions.addLine",
          "purchase-requisitions.purchase-requisition.archive": "PurchaseRequisitions.archive",
          "purchase-requisitions.purchase-requisition.close": "PurchaseRequisitions.close",
          "purchase-requisitions.purchase-requisition.create": "PurchaseRequisitions.create",
          "purchase-requisitions.purchase-requisition.get": "PurchaseRequisitions.get",
          "purchase-requisitions.purchase-requisition.list": "PurchaseRequisitions.find",
          "purchase-requisitions.purchase-requisition.remove-line": "PurchaseRequisitions.removeLine",
          "purchase-requisitions.purchase-requisition.restore": "PurchaseRequisitions.restore",
          "purchase-requisitions.purchase-requisition.revise": "PurchaseRequisitions.revise",
          "purchase-requisitions.purchase-requisition.submit": "PurchaseRequisitions.submit",
          "purchase-requisitions.purchase-requisition.update": "PurchaseRequisitions.update",
          "purchase-requisitions.purchase-requisition.update-line": "PurchaseRequisitions.updateLine",
          "purchase-returns.purchase-return.cancel": "PurchaseReturns.cancel",
          "purchase-returns.purchase-return.create": "PurchaseReturns.create",
          "purchase-returns.purchase-return.get": "PurchaseReturns.get",
          "purchase-returns.purchase-return.list": "PurchaseReturns.find",
          "purchase-returns.purchase-return.send": "PurchaseReturns.send",
          "purchase-returns.purchase-return.update": "PurchaseReturns.update",
          "purchase-suggestions.purchase-suggestion.accept": "Replenishment.accept",
          "purchase-suggestions.purchase-suggestion.dismiss": "Replenishment.dismiss",
          "purchase-suggestions.purchase-suggestion.grouped": "Replenishment.suggestions",
          "purchase-suggestions.purchase-suggestion.list": "Replenishment.find",
          "purchase-suggestions.purchase-suggestion.suggest": "Replenishment.suggest",
          "requests-for-quotation.request-for-quotation.add-line": "RequestsForQuotation.addLine",
          "requests-for-quotation.request-for-quotation.archive": "RequestsForQuotation.archive",
          "requests-for-quotation.request-for-quotation.award": "RequestsForQuotation.award",
          "requests-for-quotation.request-for-quotation.close": "RequestsForQuotation.close",
          "requests-for-quotation.request-for-quotation.compare": "RequestsForQuotation.compare",
          "requests-for-quotation.request-for-quotation.create": "RequestsForQuotation.create",
          "requests-for-quotation.request-for-quotation.get": "RequestsForQuotation.get",
          "requests-for-quotation.request-for-quotation.list": "RequestsForQuotation.find",
          "requests-for-quotation.request-for-quotation.quote": "RequestsForQuotation.quote",
          "requests-for-quotation.request-for-quotation.remove-line": "RequestsForQuotation.removeLine",
          "requests-for-quotation.request-for-quotation.restore": "RequestsForQuotation.restore",
          "requests-for-quotation.request-for-quotation.send": "RequestsForQuotation.send",
          "requests-for-quotation.request-for-quotation.update": "RequestsForQuotation.update",
        }
      `);
      // A body can't say that a line has a variant or a description: the sample has neither.
      const refused = ": ValidationError: Give a variant or a description, and not both";
      const others = Record.filter(http, (outcome, name) => outcome !== rpc[name]);
      expect(Record.map(others, (outcome) => outcome.split("\n")[0])).toEqual({
        "purchase-orders.purchase-order.add-line": refused,
        "purchase-requisitions.purchase-requisition.add-line": refused,
        "requests-for-quotation.request-for-quotation.add-line": refused,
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
