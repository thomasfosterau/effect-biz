import { describe, expect } from "vite-plus/test";
import { it, layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { clients, host, HostApi, rpcs, sendRpc, signIn, user } from "./Api.fixtures.ts";
import {
  amountOf,
  at,
  decimal,
  Host,
  hoursOf,
  inCompany,
  lineFor,
  money,
  newShop,
  quantity,
  show,
} from "./fixtures.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

/** What JSON:API wraps around every resource, the same in every document. */
const ENVELOPE = HashSet.make("links", "jsonapi", "included", "relationships");

const isList = Schema.is(Schema.Array(Schema.Json));
const isRecord: (value: Schema.Json) => value is Schema.JsonObject = Schema.is(
  Schema.Record(Schema.String, Schema.Json),
);

/** A document without {@link ENVELOPE}, which would be nearly all of it. */
const withoutEnvelope = (value: Schema.Json): Schema.Json => {
  if (isList(value)) return Array.map(value, withoutEnvelope);
  return isRecord(value)
    ? Record.map(
        Record.filter(value, (_, key) => !HashSet.has(ENVELOPE, key)),
        withoutEnvelope,
      )
    : value;
};

const { paths, tags, components } = OpenApi.fromApi(HostApi);

const headers = {};

describe("the contract", () => {
  it("is this OpenAPI document", () => {
    expect(withoutEnvelope(decodeJson(encodeJson({ paths, tags, components })))).toMatchSnapshot();
  });

  it("offers the same commands on both surfaces", () => {
    const http = Array.flatMap(Record.values(paths), ({ get, post, patch }) =>
      Array.map(
        Array.filter([get, post, patch], Predicate.isNotUndefined),
        ({ operationId }) => operationId,
      ),
    );
    expect(http.toSorted()).toEqual([...rpcs.requests.keys()].toSorted());
  });
});

layer(host, { buildPerTest: true })("sales over HTTP", (it) => {
  it.effect("goes from a quotation to an order that is invoiced and returned", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { customerId, mug } = yield* newShop();
      yield* signIn(user("ana"));
      const { approval } = yield* Host;
      yield* Ref.set(approval, "approved");

      const { data: drafted } = yield* http.quotations["quotation.create"]({
        headers,
        payload: { data: { type: "quotations", attributes: { customerId } } },
      });
      const params = { id: drafted.id };
      const about = (version: number) => ({ params, payload: { meta: { version } } });
      yield* http.quotations["quotation.add-line"]({
        params,
        payload: { meta: { ...lineFor(mug, "3"), version: 1 } },
      });
      const { data: added } = yield* http.quotations["quotation.add-line"]({
        params,
        payload: { meta: { ...hoursOf("1"), version: 2 } },
      });
      const work = yield* Effect.fromOption(Array.last(added.attributes.lines));
      yield* http.quotations["quotation.update-line"]({
        params,
        payload: { meta: { lineId: work.id, quantity: quantity("2", "HUR"), version: 3 } },
      });
      yield* http.quotations["quotation.remove-line"]({
        params,
        payload: { meta: { lineId: work.id, version: 4 } },
      });
      yield* http.quotations["quotation.send"](about(5));
      const stale = yield* Effect.flip(http.quotations["quotation.accept"](about(5)));
      expect(stale._tag).toBe("ConcurrencyConflict");
      const { data: accepted } = yield* http.quotations["quotation.accept"](about(6));
      expect(show(accepted.attributes.totals.payable)).toBe("33 AUD");

      const converting = {
        headers,
        params,
        payload: { meta: { invoicing: "on-shipment", version: 7 } },
      } as const;
      const { data: order } =
        yield* http["sales-orders"]["sales-order.create-from-quotation"](converting);
      const ofOrder = { id: order.id };
      const step = (version: number) => ({ params: ofOrder, payload: { meta: { version } } });
      yield* http["sales-orders"]["sales-order.confirm"](step(1));
      const book = yield* http["sales-orders"]["sales-order.book"]({
        query: { partyId: customerId, filter: Filter.eq("status", "confirmed") },
      });
      expect(Array.map(book.data, ({ id, attributes }) => [id, attributes.lines.length])).toEqual([
        [order.id, 1],
      ]);
      const lineId = (yield* Effect.fromOption(Array.head(order.attributes.lines))).id;
      const some = { lineId, quantity: decimal("3") };
      const { data: shipped } = yield* http["sales-orders"]["sales-order.record-fulfilment"]({
        params: ofOrder,
        payload: { meta: { movements: [{ ...some, kind: "shipped" }], version: 2 } },
      });
      expect(shipped.attributes.status).toBe("fulfilled");

      const open = yield* http["sales-invoicing"]["invoicing.invoiceable"]({ params: ofOrder });
      expect(Array.map(open.meta.charges, ({ amount }) => amountOf(amount))).toEqual(["30"]);
      yield* http["sales-invoicing"]["invoicing.request"](step(3));

      const { data: asked } = yield* http["sales-returns"]["sales-return.request"]({
        headers,
        payload: {
          data: {
            type: "sales-returns",
            attributes: {
              orderId: order.id,
              lines: [{ ...some, reason: "damaged", disposition: "scrap" }],
            },
          },
        },
      });
      const ofReturn = { id: asked.id };
      const back = yield* Effect.fromOption(Array.head(asked.attributes.lines));
      yield* http["sales-returns"]["sales-return.approve"]({
        params: ofReturn,
        payload: { meta: { version: 1 } },
      });
      yield* http["sales-returns"]["sales-return.receive"]({
        params: ofReturn,
        payload: { meta: { lines: [{ id: back.id, quantity: decimal("3") }], version: 2 } },
      });
      const { data: done } = yield* http["sales-returns"]["sales-return.complete"]({
        params: ofReturn,
        payload: { meta: { version: 3 } },
      });
      expect(Option.map(done.attributes.credit, ({ total }) => amountOf(total))).toEqual(
        Option.some("30"),
      );
      const found = yield* http["sales-returns"]["sales-return.list"]({
        query: { filter: Filter.eq("orderId", order.id) },
      });
      expect(Array.map(found.data, ({ id }) => id)).toEqual([asked.id]);
      const orders = yield* http["sales-orders"]["sales-order.list"]({
        query: { quotationId: drafted.id },
      });
      expect(Array.map(orders.data, ({ id }) => id)).toEqual([order.id]);
    }).pipe(inCompany),
  );

  it.effect("refuses a price from one who may not set it, and a document at another address", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { customerId, mug } = yield* newShop();
      yield* signIn(user("lee"));
      const { data: order } = yield* http["sales-orders"]["sales-order.create"]({
        headers,
        payload: {
          data: { type: "sales-orders", attributes: { customerId, lines: [lineFor(mug)] } },
        },
      });
      const line = yield* Effect.fromOption(Array.head(order.attributes.lines));
      const params = { id: order.id };
      const haggled = {
        lineId: line.id,
        unitPrice: Option.some(money("9")),
        priceReason: "Haggled",
        version: 1,
      };
      const denied = yield* Effect.flip(
        http["sales-orders"]["sales-order.update-line"]({ params, payload: { meta: haggled } }),
      );
      expect(denied._tag).toBe("Forbidden");
      const { data: other } = yield* http["sales-orders"]["sales-order.create"]({
        headers,
        payload: { data: { type: "sales-orders", attributes: { customerId } } },
      });
      const elsewhere = yield* Effect.flip(
        http["sales-orders"]["sales-order.update"]({
          params,
          payload: {
            data: {
              type: "sales-orders",
              id: other.id,
              attributes: { shouldShipComplete: true },
              meta: { version: 1 },
            },
          },
        }),
      );
      expect(elsewhere._tag).toBe("ValidationError");
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("sales over RPC", (it) => {
  it.effect("takes an order through a hold, a change and a cancellation", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { customerId, mug } = yield* newShop();
      yield* signIn(user("ana"));
      const { approval } = yield* Host;
      yield* Ref.set(approval, "approved");
      const order = yield* rpc["sales-orders.sales-order.create"]({
        customerId,
        lines: [lineFor(mug, "4"), hoursOf("1")],
        invoicing: "manual",
      });
      const { id } = order;
      const [goods, work] = [at(order, 0), at(order, 1)];
      yield* rpc["sales-orders.sales-order.confirm"]({ id });
      const held = yield* rpc["sales-orders.sales-order.place-hold"]({ id, reason: "Checking" });
      const { id: holdId } = yield* Effect.fromOption(Array.head(held.holds));
      yield* rpc["sales-orders.sales-order.release-hold"]({ id, holdId });
      yield* rpc["sales-orders.sales-order.amend"]({
        id,
        input: { lines: [{ lineId: goods.id, quantity: quantity("5") }] },
      });
      yield* rpc["sales-orders.sales-order.deliver"]({
        id,
        lines: [{ lineId: work.id, quantity: decimal("1") }],
      });
      const asked = yield* rpc["sales-invoicing.invoicing.request"]({
        id,
        lines: [{ lineId: work.id, quantity: decimal("1") }],
      });
      const { id: requestId } = yield* Effect.fromOption(Array.head(asked.invoiceRequests));
      yield* rpc["sales-invoicing.invoicing.record-invoiced"]({
        id,
        requestId,
        reference: "INV-1",
      });
      const rest = yield* rpc["sales-orders.sales-order.cancel"]({ id, input: {} });
      expect([rest.status, show(rest.totals.total)]).toEqual(["fulfilled", "95 AUD"]);
      const closed = yield* rpc["sales-orders.sales-order.close"]({ id });
      expect(closed.status).toBe("closed");
    }).pipe(inCompany),
  );

  it.effect("refuses a condition that it does not know, which would list everything", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const answer = yield* sendRpc("sales-orders.sales-order.list", {
        query: {},
        page: {},
        holding: { partyId: ["x"] },
      });
      expect(answer).toMatch(/partyId/);
      expect(answer).not.toMatch(/"items"/);
    }).pipe(inCompany),
  );
});
