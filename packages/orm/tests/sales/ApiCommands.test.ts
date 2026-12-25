/** The commands the flows of `Api.test.ts` pass by, on each surface: each reaches its own, at the version it names. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Line from "@thomasfosterau/effect-biz/sales/Line";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import { clients, host, signIn, user } from "./Api.fixtures.ts";
import {
  amountOf,
  at,
  decimal,
  Host,
  hoursOf,
  inCompany,
  lineFor,
  money,
  newOrder,
  newShop,
  quantity,
  ship,
} from "./fixtures.ts";

const headers = {};
const about = (version: number) => ({ payload: { meta: { version } } });

/** Runs calls in order, and gives what each answers. */
const inOrder = <A, E, R>(calls: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.all(calls, { concurrency: 1 });

/** A shop in which everything asked for is approved, and Ana is signed in. */
const openShop = Effect.fnUntraced(function* () {
  yield* signIn(user("ana"));
  yield* Ref.set((yield* Host).approval, "approved");
  return yield* newShop();
});

const milestones = [{ name: "Handover", weight: decimal("1") }] as const;

const returning = (line: Pick<Line.Line, "id">) =>
  ({ lineId: line.id, quantity: decimal("1"), reason: "damaged", disposition: "scrap" }) as const;

const creditFor = (line: Pick<Line.Line, "id">, amount: string) => ({
  reference: "CN-1",
  // A milestone invoices a share of the price, and no quantity.
  charges: [{ lineId: line.id, quantity: decimal("0"), amount: money(amount) }],
});

layer(host, { buildPerTest: true })("each command over HTTP", (it) => {
  it.effect("works a quotation", () =>
    Effect.gen(function* () {
      const { quotations } = (yield* clients).http;
      const { customerId, mug } = yield* openShop();
      const { data } = yield* quotations["quotation.create"]({
        headers,
        payload: {
          data: { type: "quotations", attributes: { customerId, lines: [lineFor(mug)] } },
        },
      });
      const params = { id: data.id };
      const steps = yield* inOrder([
        quotations["quotation.update"]({
          params,
          payload: {
            data: {
              type: "quotations",
              id: data.id,
              attributes: { terms: Option.some("Net 7") },
              meta: { version: 1 },
            },
          },
        }),
        quotations["quotation.reprice"]({ params, ...about(2) }),
        quotations["quotation.send"]({ params, ...about(2) }),
        quotations["quotation.decline"]({
          params,
          payload: { meta: { reason: "Too dear", version: 3 } },
        }),
        quotations["quotation.revise"]({ params, ...about(4) }),
        quotations["quotation.archive"]({ params, ...about(5) }),
        quotations["quotation.restore"]({ params, ...about(6) }),
        quotations["quotation.get"]({ params, query: {} }),
      ]);
      expect(
        Array.map(steps, (step) => [step.data.attributes.status, step.data.meta?.version]),
      ).toEqual([
        ["draft", 2],
        ["draft", 2],
        ["sent", 3],
        ["declined", 4],
        ["draft", 5],
        ["draft", 6],
        ["draft", 7],
        ["draft", 7],
      ]);
      const found = yield* quotations["quotation.list"]({
        query: { partyId: customerId, filter: Filter.eq("status", "draft") },
      });
      expect(Array.map(found.data, ({ id }) => id)).toEqual([data.id]);
      const { meta } = yield* quotations["quotation.expire-due"]({});
      expect(meta.expired).toEqual([]);
    }).pipe(inCompany),
  );

  it.effect("writes, holds, changes and ends an order", () =>
    Effect.gen(function* () {
      const orders = (yield* clients).http["sales-orders"];
      const { customerId, mug } = yield* openShop();
      const { data } = yield* orders["sales-order.create"]({
        headers,
        payload: {
          data: {
            type: "sales-orders",
            attributes: { customerId, lines: [lineFor(mug, "2")], invoicing: "manual" },
          },
        },
      });
      const params = { id: data.id };
      const goods = at(data.attributes, 0);
      const { data: added } = yield* orders["sales-order.add-line"]({
        params,
        payload: { meta: { ...hoursOf("1"), version: 1 } },
      });
      const work = at(added.attributes, 1);
      const written = yield* inOrder([
        orders["sales-order.update-line"]({
          params,
          payload: { meta: { lineId: goods.id, quantity: quantity("3"), version: 2 } },
        }),
        orders["sales-order.reprice"]({ params, ...about(3) }),
        orders["sales-order.update"]({
          params,
          payload: {
            data: {
              type: "sales-orders",
              id: data.id,
              attributes: { shouldShipComplete: true },
              meta: { version: 3 },
            },
          },
        }),
        orders["sales-order.archive"]({ params, ...about(4) }),
        orders["sales-order.restore"]({ params, ...about(5) }),
        orders["sales-order.confirm"]({ params, ...about(6) }),
        orders["sales-order.place-hold"]({
          params,
          payload: { meta: { reason: "Checking", version: 7 } },
        }),
      ]);
      const { data: held } = yield* Effect.fromOption(Array.last(written));
      expect([held.attributes.status, held.meta?.version]).toEqual(["on-hold", 8]);
      const { id: holdId } = yield* Effect.fromOption(Array.head(held.attributes.holds));
      const one = [{ lineId: work.id, quantity: decimal("1") }];
      const steps = yield* inOrder([
        orders["sales-order.release-hold"]({ params, payload: { meta: { holdId, version: 8 } } }),
        orders["sales-order.amend"]({
          params,
          payload: {
            meta: { lines: [{ lineId: goods.id, quantity: quantity("4") }], version: 9 },
          },
        }),
        orders["sales-order.deliver"]({ params, payload: { meta: { lines: one, version: 10 } } }),
        orders["sales-order.record-payment"]({
          params,
          payload: { meta: { status: "paid", version: 11 } },
        }),
        orders["sales-order.cancel"]({
          params,
          payload: { meta: { reason: "Changed their mind", version: 12 } },
        }),
        orders["sales-order.close"]({ params, ...about(13) }),
        orders["sales-order.reopen"]({ params, ...about(14) }),
        orders["sales-order.get"]({ params, query: {} }),
      ]);
      expect(
        Array.map(steps, (step) => [step.data.attributes.status, step.data.meta?.version]),
      ).toEqual([
        ["confirmed", 9],
        ["confirmed", 10],
        ["in-fulfilment", 11],
        ["in-fulfilment", 12],
        ["fulfilled", 13],
        ["closed", 14],
        ["fulfilled", 15],
        ["fulfilled", 15],
      ]);
      const { data: other } = yield* orders["sales-order.create"]({
        headers,
        payload: {
          data: { type: "sales-orders", attributes: { customerId, lines: [lineFor(mug)] } },
        },
      });
      const { data: emptied } = yield* orders["sales-order.remove-line"]({
        params: { id: other.id },
        payload: { meta: { lineId: at(other.attributes, 0).id, version: 1 } },
      });
      expect(emptied.attributes.lines).toEqual([]);
    }).pipe(inCompany),
  );

  it.effect("tells of milestones and invoices, and refuses a return", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const invoicing = http["sales-invoicing"];
      const { customerId, mug } = yield* openShop();
      const order = yield* newOrder([hoursOf("1")], customerId, {
        invoicing: "milestone",
        milestones,
      });
      const params = { id: order.id };
      const { id: milestoneId } = yield* Effect.fromOption(Array.head(order.milestones));
      yield* invoicing["invoicing.complete-milestone"]({
        params,
        payload: { meta: { milestoneId, version: 2 } },
      });
      const { data: asked } = yield* invoicing["invoicing.request"]({ params, ...about(3) });
      const { id: first } = yield* Effect.fromOption(Array.head(asked.attributes.invoiceRequests));
      yield* invoicing["invoicing.withdraw"]({
        params,
        payload: { meta: { requestId: first, version: 4 } },
      });
      const { data: again } = yield* invoicing["invoicing.request"]({ params, ...about(5) });
      const { id: requestId } = yield* Effect.fromOption(
        Array.last(again.attributes.invoiceRequests),
      );
      yield* invoicing["invoicing.record-invoiced"]({
        params,
        payload: { meta: { requestId, reference: "INV-1", version: 6 } },
      });
      const { data: credited } = yield* invoicing["invoicing.record-credited"]({
        params,
        payload: { meta: { ...creditFor(at(order, 0), "95"), version: 7 } },
      });
      expect(Array.map(credited.attributes.credits, ({ reference }) => reference)).toEqual([
        "CN-1",
      ]);

      const sold = yield* newOrder([lineFor(mug)], customerId);
      yield* http["sales-orders"]["sales-order.record-fulfilment"]({
        params: { id: sold.id },
        payload: { meta: { movements: [ship(at(sold, 0), "1")], version: 2 } },
      });
      const returns = http["sales-returns"];
      const { data: back } = yield* returns["sales-return.request"]({
        headers,
        payload: {
          data: {
            type: "sales-returns",
            attributes: { orderId: sold.id, lines: [returning(at(sold, 0))] },
          },
        },
      });
      yield* returns["sales-return.reject"]({
        params: { id: back.id },
        payload: { meta: { reason: "Out of time", version: 1 } },
      });
      const { data: read } = yield* returns["sales-return.get"]({
        params: { id: back.id },
        query: {},
      });
      expect(read.attributes.status).toBe("rejected");
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("each command over RPC", (it) => {
  it.effect("works a quotation until it is an order", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { customerId, mug } = yield* openShop();
      const { id } = yield* rpc["quotations.quotation.create"]({ customerId });
      const added = yield* rpc["quotations.quotation.add-line"]({
        id,
        input: lineFor(mug),
        version: 1,
      });
      const lineId = at(added, 0).id;
      const more = yield* rpc["quotations.quotation.add-line"]({ id, input: hoursOf("1") });
      const steps = yield* inOrder([
        rpc["quotations.quotation.update-line"]({
          id,
          lineId,
          input: { quantity: quantity("2") },
          version: 3,
        }),
        rpc["quotations.quotation.remove-line"]({ id, lineId: at(more, 1).id, version: 4 }),
        rpc["quotations.quotation.update"]({
          id,
          input: { terms: Option.some("Net 7") },
          version: 5,
        }),
        rpc["quotations.quotation.reprice"]({ id, version: 6 }),
        rpc["quotations.quotation.archive"]({ id, version: 6 }),
        rpc["quotations.quotation.restore"]({ id, version: 7 }),
        rpc["quotations.quotation.send"]({ id, version: 8 }),
        rpc["quotations.quotation.decline"]({ id, reason: "Too dear", version: 9 }),
        rpc["quotations.quotation.revise"]({ id, version: 10 }),
        rpc["quotations.quotation.send"]({ id, version: 11 }),
        rpc["quotations.quotation.accept"]({ id, version: 12 }),
        rpc["quotations.quotation.get"]({ id }),
      ]);
      expect(Array.map(steps, ({ audit, status }) => [status, audit.version])).toEqual([
        ["draft", 4],
        ["draft", 5],
        ["draft", 6],
        ["draft", 6],
        ["draft", 7],
        ["draft", 8],
        ["sent", 9],
        ["declined", 10],
        ["draft", 11],
        ["sent", 12],
        ["accepted", 13],
        ["accepted", 13],
      ]);
      expect(yield* rpc["quotations.quotation.expire-due"]()).toEqual([]);
      const order = yield* rpc["sales-orders.sales-order.create-from-quotation"]({
        quotationId: id,
        input: {},
        version: 13,
      });
      const holding = { quotationIds: [id] };
      const listed = yield* rpc["sales-orders.sales-order.list"]({ query: {}, page: {}, holding });
      expect(Array.map(listed.items, (each) => each.id)).toEqual([order.id]);
      const bySeller = { salesRepIds: [customerId] };
      const none = yield* rpc["quotations.quotation.list"]({
        query: {},
        page: {},
        holding: bySeller,
      });
      expect(none.items).toEqual([]);
    }).pipe(inCompany),
  );

  it.effect("writes an order, and ends another", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { customerId, mug } = yield* openShop();
      const { id } = yield* rpc["sales-orders.sales-order.create"]({ customerId });
      const added = yield* rpc["sales-orders.sales-order.add-line"]({ id, input: lineFor(mug) });
      const lineId = at(added, 0).id;
      const steps = yield* inOrder([
        rpc["sales-orders.sales-order.update-line"]({
          id,
          lineId,
          input: { quantity: quantity("2") },
          version: 2,
        }),
        rpc["sales-orders.sales-order.reprice"]({ id, version: 3 }),
        rpc["sales-orders.sales-order.update"]({
          id,
          input: { shouldShipComplete: true },
          version: 3,
        }),
        rpc["sales-orders.sales-order.remove-line"]({ id, lineId, version: 4 }),
        rpc["sales-orders.sales-order.archive"]({ id, version: 5 }),
        rpc["sales-orders.sales-order.restore"]({ id, version: 6 }),
        rpc["sales-orders.sales-order.get"]({ id }),
      ]);
      expect(Array.map(steps, ({ audit }) => audit.version)).toEqual([3, 3, 4, 5, 6, 7, 7]);

      const sold = yield* newOrder([lineFor(mug, "2")], customerId, { invoicing: "manual" });
      const movements: ReadonlyArray<SalesOrder.Movement> = [ship(at(sold, 0), "2")];
      const ended = yield* inOrder([
        rpc["sales-orders.sales-order.record-fulfilment"]({ id: sold.id, movements, version: 2 }),
        rpc["sales-orders.sales-order.record-payment"]({
          id: sold.id,
          status: "paid",
          version: 3,
        }),
        rpc["sales-orders.sales-order.close"]({ id: sold.id, version: 4 }),
        rpc["sales-orders.sales-order.reopen"]({ id: sold.id, version: 5 }),
      ]);
      expect(Array.map(ended, ({ audit, status }) => [status, audit.version])).toEqual([
        ["fulfilled", 3],
        ["fulfilled", 4],
        ["closed", 5],
        ["fulfilled", 6],
      ]);
      const book = yield* rpc["sales-orders.sales-order.book"]({
        query: {},
        page: {},
        holding: {},
      });
      expect(book.items).toEqual([]);
    }).pipe(inCompany),
  );

  it.effect("invoices milestones, credits, and settles returns", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { customerId, mug } = yield* openShop();
      const { id, ...order } = yield* newOrder([hoursOf("1")], customerId, {
        invoicing: "milestone",
        milestones,
      });
      const { id: milestoneId } = yield* Effect.fromOption(Array.head(order.milestones));
      yield* rpc["sales-invoicing.invoicing.complete-milestone"]({ id, milestoneId, version: 2 });
      const charges = yield* rpc["sales-invoicing.invoicing.invoiceable"]({ id });
      expect(Array.map(charges, ({ amount }) => amountOf(amount))).toEqual(["95"]);
      const asked = yield* rpc["sales-invoicing.invoicing.request"]({ id, version: 3 });
      const { id: requestId } = yield* Effect.fromOption(Array.head(asked.invoiceRequests));
      yield* rpc["sales-invoicing.invoicing.withdraw"]({ id, requestId, version: 4 });
      yield* rpc["sales-invoicing.invoicing.request"]({ id, version: 5 });
      const credited = yield* rpc["sales-invoicing.invoicing.record-credited"]({
        id,
        input: creditFor(at(order, 0), "95"),
        version: 6,
      });
      expect(credited.credits).toHaveLength(1);

      const sold = yield* newOrder([lineFor(mug, "2")], customerId);
      const line = at(sold, 0);
      yield* rpc["sales-orders.sales-order.record-fulfilment"]({
        id: sold.id,
        movements: [ship(line, "2")],
      });
      const ask = rpc["sales-returns.sales-return.request"]({
        orderId: sold.id,
        lines: [returning(line)],
      });
      const refused = yield* ask;
      yield* rpc["sales-returns.sales-return.reject"]({
        id: refused.id,
        reason: "Out of time",
        version: 1,
      });
      const back = yield* ask;
      const { id: backId } = yield* Effect.fromOption(Array.head(back.lines));
      const steps = yield* inOrder([
        rpc["sales-returns.sales-return.approve"]({ id: back.id, version: 1 }),
        rpc["sales-returns.sales-return.receive"]({
          id: back.id,
          input: { lines: [{ id: backId, quantity: decimal("1") }] },
          version: 2,
        }),
        rpc["sales-returns.sales-return.complete"]({ id: back.id, input: {}, version: 3 }),
        rpc["sales-returns.sales-return.get"]({ id: back.id }),
      ]);
      expect(Array.map(steps, ({ status }) => status)).toEqual([
        "approved",
        "received",
        "completed",
        "completed",
      ]);
      const listed = yield* rpc["sales-returns.sales-return.list"]({
        query: { eq: { status: "rejected" } },
        page: {},
      });
      expect(Array.map(listed.items, (each) => each.id)).toEqual([refused.id]);
    }).pipe(inCompany),
  );
});
