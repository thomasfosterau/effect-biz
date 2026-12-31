/** Every command and query on each surface: each reaches its own, at the version it names. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import { clients, host, signIn, user } from "./Api.fixtures.ts";
import {
  at,
  day,
  decimal,
  first,
  hoursOf,
  inCompany,
  lineFor,
  money,
  newProduct,
  newRange,
  quantity,
  show,
  sydney,
} from "./fixtures.ts";

const headers = {};
const about = (version: number) => ({ payload: { meta: { version } } });

/** Runs calls in order, and gives what each answers. */
const inOrder = <A, E, R>(calls: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.all(calls, { concurrency: 1 });

/** Clay and Kiln with what they sell, and Ana signed in. */
const opened = Effect.fnUntraced(function* () {
  yield* signIn(user("ana"));
  return yield* newRange();
});

interface Answer {
  readonly data: {
    readonly attributes: { readonly status: string };
    readonly meta?: { readonly version: number };
  };
}
const storyOf = (steps: ReadonlyArray<Answer>) =>
  Array.map(steps, ({ data }) => [data.attributes.status, data.meta?.version]);

interface Entity {
  readonly status: string;
  readonly audit: { readonly version: number };
}
const statesOf = (steps: ReadonlyArray<Entity>) =>
  Array.map(steps, ({ status, audit }) => [status, audit.version]);

const received = (
  reference: string,
  { id }: Pick<PurchaseOrder.OrderLine, "id">,
  amount: string,
) => ({
  reference,
  lines: [{ lineId: id, quantity: quantity(amount) }],
});

layer(host, { buildPerTest: true })("purchasing over HTTP", (it) => {
  it.effect("writes a requisition, and orders what it asks for", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const requisitions = http["purchase-requisitions"];
      const orders = http["purchase-orders"];
      const { clay, mug, nib } = yield* opened();
      const { data } = yield* requisitions["purchase-requisition.create"]({
        headers,
        payload: {
          data: {
            type: "purchase-requisitions",
            attributes: { deliverTo: sydney, lines: [lineFor(mug, "2")] },
          },
        },
      });
      const params = { id: data.id };
      const { data: added } = yield* requisitions["purchase-requisition.add-line"]({
        params,
        payload: { meta: { ...lineFor(nib, "12"), version: 1 } },
      });
      const steps = yield* inOrder([
        requisitions["purchase-requisition.update-line"]({
          params,
          payload: {
            meta: { lineId: at(added.attributes, 0).id, quantity: quantity("3"), version: 2 },
          },
        }),
        requisitions["purchase-requisition.remove-line"]({
          params,
          payload: { meta: { lineId: at(added.attributes, 1).id, version: 3 } },
        }),
        requisitions["purchase-requisition.update"]({
          params,
          payload: {
            data: {
              type: "purchase-requisitions",
              id: data.id,
              attributes: { department: Option.some("studio") },
              meta: { version: 4 },
            },
          },
        }),
        requisitions["purchase-requisition.archive"]({ params, ...about(5) }),
        requisitions["purchase-requisition.restore"]({ params, ...about(6) }),
        requisitions["purchase-requisition.submit"]({ params, ...about(7) }),
        requisitions["purchase-requisition.get"]({ params, query: {} }),
      ]);
      expect(storyOf(steps)).toEqual([
        ["draft", 3],
        ["draft", 4],
        ["draft", 5],
        ["draft", 6],
        ["draft", 7],
        ["approved", 8],
        ["approved", 8],
      ]);
      const made = yield* orders["purchase-order.create-from-requisition"]({
        headers,
        params,
        payload: { meta: {} },
      });
      expect(
        Array.map(made.data, ({ attributes }) => [
          attributes.supplierId,
          show(attributes.totals.total),
        ]),
      ).toEqual([[clay, "12 AUD"]]);
      const listed = yield* requisitions["purchase-requisition.list"]({
        query: { requesterId: "ana", partyId: clay, filter: Filter.eq("status", "sourced") },
      });
      expect(Array.map(listed.data, ({ id }) => id)).toEqual([data.id]);
      const from = yield* orders["purchase-order.list"]({ query: { requisitionId: data.id } });
      expect(from.data).toHaveLength(1);
      const { data: closed } = yield* requisitions["purchase-requisition.close"]({
        params,
        payload: { meta: { reason: "Done", version: 9 } },
      });
      expect(closed.attributes.status).toBe("closed");
    }).pipe(inCompany),
  );

  it.effect("works a request for quotation until it is awarded", () =>
    Effect.gen(function* () {
      const requests = (yield* clients).http["requests-for-quotation"];
      const { clay, kiln, mug, nib } = yield* opened();
      const { data } = yield* requests["request-for-quotation.create"]({
        headers,
        payload: {
          data: {
            type: "requests-for-quotation",
            attributes: { supplierIds: [clay], lines: [lineFor(mug, "10")] },
          },
        },
      });
      const params = { id: data.id };
      const mugs = at(data.attributes, 0);
      const { data: added } = yield* requests["request-for-quotation.add-line"]({
        params,
        payload: { meta: { ...lineFor(nib), version: 1 } },
      });
      const steps = yield* inOrder([
        requests["request-for-quotation.remove-line"]({
          params,
          payload: { meta: { lineId: at(added.attributes, 1).id, version: 2 } },
        }),
        requests["request-for-quotation.update"]({
          params,
          payload: {
            data: {
              type: "requests-for-quotation",
              id: data.id,
              attributes: { supplierIds: [clay, kiln] },
              meta: { version: 3 },
            },
          },
        }),
        requests["request-for-quotation.send"]({ params, ...about(4) }),
        requests["request-for-quotation.get"]({ params, query: {} }),
      ]);
      expect(storyOf(steps)).toEqual([
        ["draft", 3],
        ["draft", 4],
        ["sent", 5],
        ["sent", 5],
      ]);
      const { data: quoted } = yield* requests["request-for-quotation.quote"]({
        params,
        payload: {
          meta: {
            supplierId: kiln,
            lines: [{ lineId: mugs.id, unitPrice: money("3") }],
            version: 5,
          },
        },
      });
      const { meta } = yield* requests["request-for-quotation.compare"]({ params });
      expect(Array.map(first(meta.lines).quotes, ({ total }) => show(total))).toEqual(["30 AUD"]);
      const { data: made } = yield* requests["request-for-quotation.award"]({
        params,
        payload: {
          meta: { lines: [{ lineId: mugs.id, quoteId: first(quoted.attributes.quotes).id }] },
        },
      });
      expect(Array.map(made, ({ attributes }) => attributes.supplierId)).toEqual([kiln]);
      const listed = yield* requests["request-for-quotation.list"]({
        query: { supplierId: kiln, filter: Filter.eq("status", "closed") },
      });
      expect(Array.map(listed.data, ({ id }) => id)).toEqual([data.id]);
      yield* requests["request-for-quotation.archive"]({ params, ...about(7) });
      yield* requests["request-for-quotation.restore"]({ params, ...about(8) });
    }).pipe(inCompany),
  );

  it.effect("takes an order from a draft to its match data", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const orders = http["purchase-orders"];
      const receiving = http["purchase-receiving"];
      const { clay, mug } = yield* opened();
      const { data } = yield* orders["purchase-order.create"]({
        headers,
        payload: {
          data: {
            type: "purchase-orders",
            attributes: { supplierId: clay, deliverTo: sydney, lines: [lineFor(mug, "10")] },
          },
        },
      });
      const params = { id: data.id };
      const mugs = at(data.attributes, 0);
      const { data: added } = yield* orders["purchase-order.add-line"]({
        params,
        payload: { meta: { ...hoursOf("1"), version: 1 } },
      });
      const hours = at(added.attributes, 1);
      const steps = yield* inOrder([
        orders["purchase-order.update-line"]({
          params,
          payload: { meta: { lineId: mugs.id, quantity: decimal("8"), version: 2 } },
        }),
        orders["purchase-order.remove-line"]({
          params,
          payload: { meta: { lineId: hours.id, version: 3 } },
        }),
        orders["purchase-order.update"]({
          params,
          payload: {
            data: {
              type: "purchase-orders",
              id: data.id,
              attributes: { supplierReference: Option.some("CL-9") },
              meta: { version: 4 },
            },
          },
        }),
        orders["purchase-order.submit"]({ params, ...about(5) }),
        orders["purchase-order.revise"]({ params, ...about(6) }),
        orders["purchase-order.submit"]({ params, ...about(7) }),
        orders["purchase-order.send"]({ params, ...about(8) }),
        orders["purchase-order.amend"]({
          params,
          payload: { meta: { lines: [{ lineId: mugs.id, quantity: decimal("9") }], version: 9 } },
        }),
        receiving["receiving.receive"]({
          params,
          payload: {
            meta: {
              reference: "GR-1",
              lines: [{ lineId: mugs.id, quantity: quantity("6"), outcome: "held" }],
              version: 10,
            },
          },
        }),
        receiving["receiving.inspect"]({
          params,
          payload: { meta: { ...received("QC-1", mugs, "6"), version: 11 } },
        }),
        orders["purchase-order.cancel"]({ params, ...about(12) }),
        orders["purchase-order.close"]({ params, ...about(13) }),
        orders["purchase-order.archive"]({ params, ...about(14) }),
        orders["purchase-order.restore"]({ params, ...about(15) }),
        orders["purchase-order.reopen"]({ params, ...about(16) }),
        orders["purchase-order.get"]({ params, query: {} }),
      ]);
      expect(storyOf(steps)).toEqual([
        ["draft", 3],
        ["draft", 4],
        ["draft", 5],
        ["approved", 6],
        ["draft", 7],
        ["approved", 8],
        ["sent", 9],
        ["sent", 10],
        ["partially-received", 11],
        ["partially-received", 12],
        ["received", 13],
        ["closed", 14],
        ["closed", 15],
        ["closed", 16],
        ["received", 17],
        ["received", 17],
      ]);
      const open = yield* receiving["receiving.received-not-billed"]({
        query: { supplierId: clay },
      });
      expect(Array.map(open.data, ({ attributes }) => show(attributes.total))).toEqual(["24 AUD"]);
      yield* receiving["receiving.record-bill"]({
        params,
        payload: {
          meta: {
            reference: "BILL-1",
            lines: [{ lineId: mugs.id, quantity: quantity("6"), amount: money("24") }],
            version: 17,
          },
        },
      });
      const { meta } = yield* receiving["receiving.match-data"]({ params });
      expect([meta.isOverBilled, show(first(meta.lines).billedAmount)]).toEqual([false, "24 AUD"]);
      const shipped = yield* Effect.flip(
        receiving["receiving.confirm-shipment"]({
          params,
          payload: { meta: { ...received("SHIP-1", mugs, "1"), version: 18 } },
        }),
      );
      expect(shipped._tag).toBe("ValidationError");
      const elsewhere = yield* Effect.flip(
        orders["purchase-order.update"]({
          params,
          payload: {
            data: {
              type: "purchase-orders",
              id: yield* Effect.map(
                orders["purchase-order.create"]({
                  headers,
                  payload: { data: { type: "purchase-orders", attributes: { supplierId: clay } } },
                }),
                (other) => other.data.id,
              ),
              attributes: {},
              meta: { version: 1 },
            },
          },
        }),
      );
      expect(elsewhere._tag).toBe("ValidationError");
    }).pipe(inCompany),
  );

  it.effect("suggests, groups, accepts and dismisses", () =>
    Effect.gen(function* () {
      const suggestions = (yield* clients).http["purchase-suggestions"];
      const { clay, mug, nib } = yield* opened();
      const { data } = yield* suggestions["purchase-suggestion.suggest"]({
        payload: {
          meta: {
            run: "monday",
            needs: [
              { ...lineFor(mug, "5"), warehouseId: "SYD", neededBy: day("1970-02-01") },
              { ...lineFor(nib, "12"), warehouseId: "SYD" },
            ],
          },
        },
      });
      const { meta } = yield* suggestions["purchase-suggestion.grouped"]({
        payload: { meta: { supplierId: clay, warehouseId: "SYD" } },
      });
      expect(Array.map(meta.items, (each) => each.suggestions.length)).toEqual([2]);
      const [mugs, nibs] = Array.map(data, ({ id }) => id);
      const accepted = yield* suggestions["purchase-suggestion.accept"]({
        payload: { meta: { ids: Array.fromNullishOr(mugs) } },
      });
      expect(Option.isSome(first(accepted.data).attributes.orderId)).toBe(true);
      yield* suggestions["purchase-suggestion.dismiss"]({
        payload: { meta: { ids: Array.fromNullishOr(nibs) } },
      });
      const left = yield* suggestions["purchase-suggestion.list"]({
        query: { supplierId: clay, filter: Filter.eq("status", "dismissed") },
      });
      expect(Array.map(left.data, ({ id }) => id)).toEqual([nibs]);
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("purchasing over RPC", (it) => {
  it.effect("writes a requisition, and orders what it asks for", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { mug, nib } = yield* opened();
      const { id } = yield* rpc["purchase-requisitions.purchase-requisition.create"]({
        deliverTo: sydney,
        lines: [lineFor(mug, "2")],
      });
      const added = yield* rpc["purchase-requisitions.purchase-requisition.add-line"]({
        id,
        input: lineFor(nib, "12"),
        version: 1,
      });
      const steps = yield* inOrder([
        rpc["purchase-requisitions.purchase-requisition.update-line"]({
          id,
          lineId: at(added, 0).id,
          input: { quantity: quantity("3") },
          version: 2,
        }),
        rpc["purchase-requisitions.purchase-requisition.remove-line"]({
          id,
          lineId: at(added, 1).id,
          version: 3,
        }),
        rpc["purchase-requisitions.purchase-requisition.update"]({
          id,
          input: { department: Option.some("studio") },
          version: 4,
        }),
        rpc["purchase-requisitions.purchase-requisition.archive"]({ id, version: 5 }),
        rpc["purchase-requisitions.purchase-requisition.restore"]({ id, version: 6 }),
        rpc["purchase-requisitions.purchase-requisition.submit"]({ id, version: 7 }),
        rpc["purchase-requisitions.purchase-requisition.get"]({ id }),
      ]);
      expect(statesOf(steps)).toEqual([
        ["draft", 3],
        ["draft", 4],
        ["draft", 5],
        ["draft", 6],
        ["draft", 7],
        ["approved", 8],
        ["approved", 8],
      ]);
      const again = yield* inOrder([
        rpc["purchase-requisitions.purchase-requisition.revise"]({ id, version: 8 }),
        rpc["purchase-requisitions.purchase-requisition.submit"]({ id, version: 9 }),
      ]);
      expect(statesOf(again)).toEqual([
        ["draft", 9],
        ["approved", 10],
      ]);
      const made = yield* rpc["purchase-orders.purchase-order.create-from-requisition"]({
        requisitionId: id,
        input: {},
      });
      const from = yield* rpc["purchase-orders.purchase-order.list"]({
        query: {},
        page: {},
        holding: { requisitionIds: [id] },
      });
      expect(Array.map(from.items, (each) => each.id)).toEqual(Array.map(made, (each) => each.id));
      yield* rpc["purchase-requisitions.purchase-requisition.close"]({ id, reason: "Done" });
      const listed = yield* rpc["purchase-requisitions.purchase-requisition.list"]({
        query: { eq: { status: "closed" } },
        page: {},
        holding: { requesterIds: ["ana"] },
      });
      expect(Array.map(listed.items, (each) => each.id)).toEqual([id]);
    }).pipe(inCompany),
  );

  it.effect("works a request for quotation until it is awarded", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { clay, kiln, mug, nib } = yield* opened();
      const { id, lines } = yield* rpc["requests-for-quotation.request-for-quotation.create"]({
        supplierIds: [clay],
        lines: [lineFor(mug, "10")],
      });
      const mugs = at({ lines }, 0);
      const added = yield* rpc["requests-for-quotation.request-for-quotation.add-line"]({
        id,
        input: lineFor(nib),
        version: 1,
      });
      const steps = yield* inOrder([
        rpc["requests-for-quotation.request-for-quotation.remove-line"]({
          id,
          lineId: at(added, 1).id,
          version: 2,
        }),
        rpc["requests-for-quotation.request-for-quotation.update"]({
          id,
          input: { supplierIds: [clay, kiln] },
          version: 3,
        }),
        rpc["requests-for-quotation.request-for-quotation.send"]({ id, version: 4 }),
        rpc["requests-for-quotation.request-for-quotation.get"]({ id }),
      ]);
      expect(statesOf(steps)).toEqual([
        ["draft", 3],
        ["draft", 4],
        ["sent", 5],
        ["sent", 5],
      ]);
      const { quotes } = yield* rpc["requests-for-quotation.request-for-quotation.quote"]({
        id,
        input: { supplierId: kiln, lines: [{ lineId: mugs.id, unitPrice: money("3") }] },
        version: 5,
      });
      const compared = yield* rpc["requests-for-quotation.request-for-quotation.compare"]({ id });
      expect(Array.map(first(compared).quotes, ({ total }) => show(total))).toEqual(["30 AUD"]);
      const made = yield* rpc["requests-for-quotation.request-for-quotation.award"]({
        id,
        input: { lines: [{ lineId: mugs.id, quoteId: first(quotes).id }] },
      });
      expect(Array.map(made, ({ supplierId }) => supplierId)).toEqual([kiln]);
      const { id: other } = yield* rpc["requests-for-quotation.request-for-quotation.create"]({});
      const ended = yield* inOrder([
        rpc["requests-for-quotation.request-for-quotation.close"]({
          id: other,
          reason: "Not needed",
          version: 1,
        }),
        rpc["requests-for-quotation.request-for-quotation.archive"]({ id: other, version: 2 }),
        rpc["requests-for-quotation.request-for-quotation.restore"]({ id: other, version: 3 }),
      ]);
      expect(statesOf(ended)).toEqual([
        ["closed", 2],
        ["closed", 3],
        ["closed", 4],
      ]);
      const listed = yield* rpc["requests-for-quotation.request-for-quotation.list"]({
        query: {},
        page: {},
        holding: { supplierIds: [kiln] },
      });
      expect(Array.map(listed.items, (each) => each.id)).toEqual([id]);
    }).pipe(inCompany),
  );

  it.effect("takes an order from a draft to its match data", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { clay, mug } = yield* opened();
      const { id, lines } = yield* rpc["purchase-orders.purchase-order.create"]({
        supplierId: clay,
        deliverTo: sydney,
        lines: [lineFor(mug, "10")],
      });
      const mugs = at({ lines }, 0);
      const added = yield* rpc["purchase-orders.purchase-order.add-line"]({
        id,
        input: hoursOf("1"),
        version: 1,
      });
      const steps = yield* inOrder([
        rpc["purchase-orders.purchase-order.update-line"]({
          id,
          lineId: mugs.id,
          input: { quantity: decimal("8") },
          version: 2,
        }),
        rpc["purchase-orders.purchase-order.remove-line"]({
          id,
          lineId: at(added, 1).id,
          version: 3,
        }),
        rpc["purchase-orders.purchase-order.update"]({
          id,
          input: { supplierReference: Option.some("CL-9") },
          version: 4,
        }),
        rpc["purchase-orders.purchase-order.submit"]({ id, version: 5 }),
        rpc["purchase-orders.purchase-order.revise"]({ id, version: 6 }),
        rpc["purchase-orders.purchase-order.submit"]({ id, version: 7 }),
        rpc["purchase-orders.purchase-order.send"]({ id, version: 8 }),
        rpc["purchase-orders.purchase-order.amend"]({
          id,
          input: { lines: [{ lineId: mugs.id, quantity: decimal("9") }] },
          version: 9,
        }),
        rpc["purchase-receiving.receiving.receive"]({
          id,
          input: {
            reference: "GR-1",
            lines: [{ lineId: mugs.id, quantity: quantity("6"), outcome: "held" }],
          },
          version: 10,
        }),
        rpc["purchase-receiving.receiving.inspect"]({
          id,
          input: received("QC-1", mugs, "6"),
          version: 11,
        }),
        rpc["purchase-orders.purchase-order.cancel"]({ id, input: {}, version: 12 }),
        rpc["purchase-orders.purchase-order.close"]({ id, version: 13 }),
        rpc["purchase-orders.purchase-order.archive"]({ id, version: 14 }),
        rpc["purchase-orders.purchase-order.restore"]({ id, version: 15 }),
        rpc["purchase-orders.purchase-order.reopen"]({ id, version: 16 }),
        rpc["purchase-orders.purchase-order.get"]({ id }),
      ]);
      expect(Array.map(statesOf(steps), ([status]) => status)).toEqual([
        "draft",
        "draft",
        "draft",
        "approved",
        "draft",
        "approved",
        "sent",
        "sent",
        "partially-received",
        "partially-received",
        "received",
        "closed",
        "closed",
        "closed",
        "received",
        "received",
      ]);
      const open = yield* rpc["purchase-receiving.receiving.received-not-billed"]({});
      expect(Array.map(open.items, ({ total }) => show(total))).toEqual(["24 AUD"]);
      yield* rpc["purchase-receiving.receiving.record-bill"]({
        id,
        input: {
          reference: "BILL-1",
          lines: [{ lineId: mugs.id, quantity: quantity("6"), amount: money("24") }],
        },
        version: 17,
      });
      const matched = yield* rpc["purchase-receiving.receiving.match-data"]({ id });
      expect(matched.isOverBilled).toBe(false);
      const shipped = yield* Effect.flip(
        rpc["purchase-receiving.receiving.confirm-shipment"]({
          id,
          input: received("SHIP-1", mugs, "1"),
        }),
      );
      expect(shipped._tag).toBe("ValidationError");
    }).pipe(inCompany),
  );

  it.effect("suggests, groups, accepts and dismisses", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { clay, mug } = yield* opened();
      const lone = yield* newProduct("Glaze");
      const made = yield* rpc["purchase-suggestions.purchase-suggestion.suggest"]({
        run: "monday",
        needs: [
          { ...lineFor(mug, "5"), warehouseId: "SYD" },
          { ...lineFor(lone), warehouseId: "SYD" },
        ],
      });
      const [mugs, glaze] = [at({ lines: made }, 0), at({ lines: made }, 1)];
      const { items } = yield* rpc["purchase-suggestions.purchase-suggestion.grouped"]({
        supplierId: clay,
      });
      expect(
        Array.flatMap(items, ({ suggestions }) => Array.map(suggestions, (_) => _.id)),
      ).toEqual([mugs.id]);
      const [accepted] = yield* rpc["purchase-suggestions.purchase-suggestion.accept"]({
        ids: [mugs.id],
        as: "requisition",
      });
      const [dismissed] = yield* rpc["purchase-suggestions.purchase-suggestion.dismiss"]({
        ids: [glaze.id],
        reason: "Enough",
      });
      expect([accepted?.status, dismissed?.status]).toEqual(["accepted", "dismissed"]);
      const left = yield* rpc["purchase-suggestions.purchase-suggestion.list"]({
        query: { eq: { status: "open" } },
        page: {},
        holding: { supplierIds: [clay] },
      });
      expect(left.items).toEqual([]);
    }).pipe(inCompany),
  );
});
