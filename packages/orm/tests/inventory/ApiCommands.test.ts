/** Every command and query on each surface: each reaches its own, at the version it names. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { clients, host, signIn, user } from "./Api.fixtures.ts";
import {
  amountOf,
  day,
  decimal,
  first,
  inCompany,
  inside,
  money,
  need,
  newProduct,
  newShelf,
  newWarehouse,
  outside,
  quantity,
  receive,
  show,
  some,
} from "./fixtures.ts";

const headers = {};
const about = (version: number) => ({ payload: { meta: { version } } });

/** Runs calls in order, and gives what each answers. */
const inOrder = <A, E, R>(calls: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.all(calls, { concurrency: 1 });

/** Sydney with mugs in it, and Ana signed in. */
const opened = Effect.fnUntraced(function* () {
  yield* signIn(user("ana"));
  const { sydney, mug } = yield* newShelf();
  const companyId = yield* Tenancy.currentCompany;

  return { sydney, mug, companyId, variantId: mug.variantId, shelf: sydney.defaults.stock };
});

const versionsOf = (
  answers: ReadonlyArray<{ readonly data: { readonly meta?: { readonly version: number } } }>,
) => Array.map(answers, ({ data }) => data.meta?.version);

interface Answer {
  readonly data: {
    readonly attributes: { readonly status: string };
    readonly meta?: { readonly version: number };
  };
}
const storyOf = (steps: ReadonlyArray<Answer>) =>
  Array.map(steps, ({ data }) => `${data.attributes.status} ${data.meta?.version}`);

interface Audited {
  readonly audit: { readonly version: number };
}
const versionsIn = (steps: ReadonlyArray<Audited>) =>
  Array.map(steps, ({ audit }) => audit.version);

interface Entity extends Audited {
  readonly status: string;
}
const statesOf = (steps: ReadonlyArray<Entity>) =>
  Array.map(steps, ({ status, audit }) => `${status} ${audit.version}`);

const idsOf = (items: ReadonlyArray<{ readonly id: string }>) => Array.map(items, ({ id }) => id);

layer(host, { buildPerTest: true })("inventory over HTTP", (it) => {
  it.effect("sets up warehouses and their locations", () =>
    Effect.gen(function* () {
      const { warehouses } = (yield* clients).http;
      yield* signIn(user("ana"));
      const before = yield* warehouses["settings.get"]({ query: {} });
      expect(before.data).toEqual([]);
      const set = yield* warehouses["settings.configure"]({
        payload: { meta: { valuation: { method: "average" } } },
      });
      expect(Option.map(set.data.attributes.valuation, ({ method }) => method)).toEqual(
        Option.some("average"),
      );
      expect((yield* warehouses["settings.get"]({ query: {} })).data).toHaveLength(1);
      const { data } = yield* warehouses["warehouse.create"]({
        headers,
        payload: { data: { type: "warehouses", attributes: { code: "SYD", name: "Sydney" } } },
      });
      const params = { id: data.id };
      const steps = yield* inOrder([
        warehouses["warehouse.update"]({
          params,
          payload: {
            data: {
              type: "warehouses",
              id: data.id,
              attributes: { name: "Sydney West" },
              meta: { version: 1 },
            },
          },
        }),
        warehouses["warehouse.archive"]({ params, ...about(2) }),
        warehouses["warehouse.restore"]({ params, ...about(3) }),
        warehouses["warehouse.get"]({ params, query: {} }),
      ]);
      expect(versionsOf(steps)).toEqual([2, 3, 4, 4]);
      const { data: aisle } = yield* warehouses["location.create"]({
        headers,
        payload: {
          data: { type: "stock-locations", attributes: { warehouseId: data.id, code: "A" } },
        },
      });
      const { data: bin } = yield* warehouses["location.create"]({
        headers,
        payload: {
          data: { type: "stock-locations", attributes: { warehouseId: data.id, code: "A-1" } },
        },
      });
      const at = { params: { id: bin.id } };
      const moved = yield* inOrder([
        warehouses["location.move"]({
          ...at,
          payload: { meta: { parentId: Option.some(aisle.id), version: 1 } },
        }),
        warehouses["location.update"]({
          ...at,
          payload: {
            data: {
              type: "stock-locations",
              id: bin.id,
              attributes: { isPickable: false },
              meta: { version: 2 },
            },
          },
        }),
        warehouses["location.archive"]({ ...at, ...about(3) }),
        warehouses["location.restore"]({ ...at, ...about(4) }),
        warehouses["location.get"]({ ...at, query: {} }),
      ]);
      expect(versionsOf(moved)).toEqual([2, 3, 4, 5, 5]);
      const within = yield* warehouses["location.list"]({
        query: { parentId: aisle.id, filter: Filter.eq("isPickable", false) },
      });
      expect(idsOf(within.data)).toEqual([bin.id]);
      const all = yield* warehouses["warehouse.list"]({
        query: { filter: Filter.eq("code", "SYD") },
      });
      expect(idsOf(all.data)).toEqual([data.id]);
    }).pipe(inCompany),
  );

  it.effect("posts, takes back, traces and sets aside stock", () =>
    Effect.gen(function* () {
      const { inventory } = (yield* clients).http;
      const { sydney, companyId, shelf } = yield* opened();
      const { variantId } = yield* newProduct("Tin", {
        tracking: { mode: "lot", hasExpiry: false },
      });
      const { data: lot } = yield* inventory["lot.register"]({
        headers,
        payload: { data: { type: "stock-lots", attributes: { variantId, code: "L-1" } } },
      });
      const { data: known } = yield* inventory["lot.update"]({
        params: { id: lot.id },
        payload: {
          data: {
            type: "stock-lots",
            id: lot.id,
            attributes: { supplierReference: Option.some("K-9") },
            meta: { version: 1 },
          },
        },
      });
      expect(known.meta?.version).toBe(2);
      const line = {
        variantId,
        from: outside("supplier"),
        to: inside(sydney),
        unitCost: money("4"),
      };
      const posting = yield* inventory["stock.post"]({
        headers,
        payload: {
          meta: {
            companyId,
            kind: "receipt",
            lines: [
              { ...line, quantity: quantity("5"), lotId: lot.id },
              { ...line, quantity: quantity("3"), lot: { code: "L-2" } },
            ],
          },
        },
      });
      const extra = yield* inventory["stock.post"]({
        headers,
        payload: {
          meta: {
            companyId,
            kind: "receipt",
            lines: [{ ...line, quantity: quantity("1"), lot: { code: "L-2" } }],
          },
        },
      });
      yield* inventory["stock.reverse"]({ payload: { meta: { postingId: extra.meta.id } } });
      const of = { filter: Filter.eq("variantId", variantId) };
      const moves = yield* inventory["stock.moves"]({
        query: { lotId: lot.id, locationId: shelf, filter: Filter.eq("kind", "receipt") },
      });
      expect(idsOf(moves.data)).toEqual([first(posting.meta.moves).id]);
      const levels = yield* inventory["stock.levels"]({ query: { ...of, lotId: lot.id } });
      expect(
        Array.map(levels.data, (each) => amountOf({ amount: each.attributes.onHand })),
      ).toEqual(["5"]);
      const requested = yield* inventory["reservation.request"]({
        payload: {
          meta: {
            companyId,
            demand: "sales-order",
            documentId: "A",
            lines: [{ lineId: "1", variantId, quantity: quantity("6"), warehouseId: sydney.id }],
          },
        },
      });
      const { id } = first(requested.data);
      yield* inventory["reservation.allocate"]({
        payload: { meta: { companyId, warehouseId: sydney.id, variantIds: [variantId] } },
      });
      const promised = yield* inventory["reservation.get"]({ params: { id }, query: {} });
      expect(promised.data.attributes.isShort).toBe(false);
      const expected = yield* inventory["arrival.expect"]({
        payload: {
          meta: {
            companyId,
            supply: "purchase-order",
            documentId: "PO-1",
            lines: [{ lineId: "1", variantId, quantity: quantity("4"), warehouseId: sydney.id }],
          },
        },
      });
      const arriving = yield* inventory["arrival.list"]({ query: of });
      expect(idsOf(arriving.data)).toEqual(idsOf(expected.data));
      const { meta } = yield* inventory["stock.availability"]({
        payload: { meta: { companyId, variantIds: [variantId] } },
      });
      expect(
        Array.map(meta.availability, ({ available, projected }) => [
          amountOf({ amount: available }),
          amountOf({ amount: projected }),
        ]),
      ).toEqual([["2", "6"]]);
      const held = yield* inventory["stock.as-of"]({
        payload: { meta: { companyId, variantIds: [variantId] } },
      });
      expect(held.meta.held).toHaveLength(2);
      const released = yield* inventory["reservation.release"]({
        payload: { meta: { companyId, demand: "sales-order", documentId: "A" } },
      });
      expect(Array.map(released.data, ({ attributes }) => attributes.status)).toEqual(["released"]);
      const listed = yield* inventory["reservation.list"]({
        query: { filter: Filter.eq("documentId", "A") },
      });
      expect(idsOf(listed.data)).toEqual([id]);
      const trace = yield* inventory["lot.trace"]({
        params: { id: lot.id },
        payload: { meta: { direction: "backward" } },
      });
      expect(trace.meta.moves).toHaveLength(1);
      const lots = yield* inventory["lot.list"]({ query: { filter: Filter.eq("code", "L-1") } });
      expect(idsOf(lots.data)).toEqual([lot.id]);
      const got = yield* inventory["lot.get"]({ params: { id: lot.id }, query: {} });
      expect(got.data.attributes.code).toBe("L-1");
    }).pipe(inCompany),
  );

  it.effect("values stock", () =>
    Effect.gen(function* () {
      const valuation = (yield* clients).http["stock-valuation"];
      const { sydney, mug, companyId, variantId } = yield* opened();
      const { id, moves } = yield* receive(sydney, mug, "10");
      const landed = yield* valuation["valuation.land"]({
        headers,
        payload: { meta: { companyId, postingIds: [id], cost: money("5"), basis: "quantity" } },
      });
      expect(Array.map(landed.data, ({ attributes }) => show(attributes.total))).toEqual(["5 AUD"]);
      const entries = yield* valuation["valuation.entries"]({
        query: { moveId: first(moves).id, filter: Filter.eq("kind", "in") },
      });
      expect(entries.data).toHaveLength(1);
      const standard = yield* valuation["valuation.set-standard"]({
        payload: { meta: { companyId, variantId, cost: money("3") } },
      });
      const { meta } = yield* valuation["valuation.revalue"]({
        payload: { meta: { companyId, method: "standard", reason: "New policy" } },
      });
      expect(meta.revalued).toBe(1);
      const report = yield* valuation["valuation.report"]({ payload: { meta: { companyId } } });
      expect(amountOf({ amount: report.meta.total })).toBe("30");
      const costs = yield* valuation["valuation.costs"]({
        query: { filter: Filter.eq("method", "standard") },
      });
      expect(idsOf(costs.data)).toEqual([standard.data.id]);
    }).pipe(inCompany),
  );

  it.effect("receives goods and moves them between warehouses", () =>
    Effect.gen(function* () {
      const documents = (yield* clients).http["stock-documents"];
      const { sydney, variantId } = yield* opened();
      const perth = yield* newWarehouse("PER");
      const { data: receipt } = yield* documents["receipt.create"]({
        headers,
        payload: {
          data: {
            type: "stock-receipts",
            attributes: {
              warehouseId: sydney.id,
              origin: { kind: "purchase-order", id: "PO-1" },
              lines: [
                {
                  variantId,
                  quantity: quantity("6"),
                  outcome: "held",
                  unitCost: money("4"),
                },
              ],
            },
          },
        },
      });
      const { id: lineId } = first(receipt.attributes.lines);
      const about1 = { params: { id: receipt.id } };
      const { data: changed } = yield* documents["receipt.update"]({
        ...about1,
        payload: {
          data: {
            type: "stock-receipts",
            id: receipt.id,
            attributes: { reference: Option.some("DN-1") },
            meta: { version: 1 },
          },
        },
      });
      expect(changed.attributes.reference).toEqual(Option.some("DN-1"));
      const steps = yield* inOrder([
        documents["receipt.post"]({ ...about1, ...about(2) }),
        documents["receipt.inspect"]({
          ...about1,
          payload: { meta: { lines: [{ lineId, accepted: decimal("6") }], version: 3 } },
        }),
        documents["receipt.get"]({ ...about1, query: {} }),
      ]);
      expect(storyOf(steps)).toEqual(["posted 3", "posted 4", "posted 4"]);
      const listed = yield* documents["receipt.list"]({ query: { originId: "PO-1" } });
      expect(idsOf(listed.data)).toEqual([receipt.id]);

      const transferTo = (amount: string) =>
        documents["transfer.create"]({
          headers,
          payload: {
            data: {
              type: "stock-transfers",
              attributes: {
                fromWarehouseId: sydney.id,
                toWarehouseId: perth.id,
                lines: [{ variantId, quantity: quantity(amount) }],
              },
            },
          },
        });
      const { data: transfer } = yield* transferTo("4");
      const params = { id: transfer.id };
      const on = first(transfer.attributes.lines).id;
      const sent = yield* inOrder([
        documents["transfer.update"]({
          params,
          payload: {
            data: {
              type: "stock-transfers",
              id: transfer.id,
              attributes: { expectedOn: Option.some(day("2026-02-01")) },
              meta: { version: 1 },
            },
          },
        }),
        documents["transfer.confirm"]({ params, ...about(2) }),
        documents["transfer.ship"]({ params, ...about(3) }),
        documents["transfer.receive"]({
          params,
          payload: { meta: { lines: [{ lineId: on, received: decimal("4") }], version: 4 } },
        }),
        documents["transfer.get"]({ params, query: {} }),
      ]);
      expect(storyOf(sent)).toEqual([
        "draft 2",
        "confirmed 3",
        "in-transit 4",
        "received 5",
        "received 5",
      ]);
      const { data: other } = yield* transferTo("1");
      const { data: called } = yield* documents["transfer.cancel"]({
        params: { id: other.id },
        payload: { meta: { reason: "Not needed", version: 1 } },
      });
      expect(called.attributes.status).toBe("cancelled");
      const closing = documents["transfer.close"]({ params, ...about(5) });
      expect((yield* Effect.flip(closing))._tag).toBe("InvalidTransition");
      const transfers = yield* documents["transfer.list"]({
        query: { filter: Filter.eq("status", "received") },
      });
      expect(idsOf(transfers.data)).toEqual([transfer.id]);
    }).pipe(inCompany),
  );

  it.effect("puts stock right", () =>
    Effect.gen(function* () {
      const documents = (yield* clients).http["stock-documents"];
      const { sydney, mug, variantId, shelf } = yield* opened();
      yield* receive(sydney, mug, "10");
      const adjust = documents["adjustment.create"]({
        headers,
        payload: {
          data: {
            type: "stock-adjustments",
            attributes: {
              warehouseId: sydney.id,
              reason: "damaged",
              lines: [{ locationId: shelf, variantId, change: quantity("-2") }],
            },
          },
        },
      });
      const { data } = yield* adjust;
      const params = { id: data.id };
      const steps = yield* inOrder([
        documents["adjustment.update"]({
          params,
          payload: {
            data: {
              type: "stock-adjustments",
              id: data.id,
              attributes: { notes: Option.some("A dropped box") },
              meta: { version: 1 },
            },
          },
        }),
        documents["adjustment.submit"]({ params, ...about(2) }),
        documents["adjustment.get"]({ params, query: {} }),
      ]);
      expect(storyOf(steps)).toEqual(["draft 2", "posted 3", "posted 3"]);
      const { data: other } = yield* adjust;
      yield* documents["adjustment.cancel"]({ params: { id: other.id }, ...about(1) });
      const adjustments = yield* documents["adjustment.list"]({
        query: { filter: Filter.eq("status", "cancelled") },
      });
      expect(idsOf(adjustments.data)).toEqual([other.id]);

      const open = documents["stocktake.open"]({
        headers,
        payload: { data: { type: "stocktakes", attributes: { warehouseId: sydney.id } } },
      });
      const { data: stocktake } = yield* open;
      const about1 = { params: { id: stocktake.id } };
      const counted = yield* inOrder([
        documents["stocktake.count"]({
          ...about1,
          payload: {
            meta: {
              lines: [{ locationId: shelf, variantId, quantity: quantity("7") }],
              version: 1,
            },
          },
        }),
        documents["stocktake.submit"]({
          ...about1,
          payload: { meta: { comment: "Counted twice", version: 2 } },
        }),
        documents["stocktake.get"]({ ...about1, query: {} }),
      ]);
      expect(storyOf(counted)).toEqual(["counting 2", "posted 3", "posted 3"]);
      const { data: again } = yield* open;
      yield* documents["stocktake.cancel"]({ params: { id: again.id }, ...about(1) });
      const due = yield* documents["stocktake.open-due"]({
        payload: { meta: { warehouseId: sydney.id, every: { a: 7, b: 30, c: 90 } } },
      });
      expect(due.data).toEqual([]);
      const stocktakes = yield* documents["stocktake.list"]({
        query: { filter: Filter.eq("status", "posted") },
      });
      expect(idsOf(stocktakes.data)).toEqual([stocktake.id]);
    }).pipe(inCompany),
  );

  it.effect("ships what was promised", () =>
    Effect.gen(function* () {
      const { shipments } = (yield* clients).http;
      const { sydney, mug, shelf } = yield* opened();
      yield* receive(sydney, mug, "10");
      yield* need(sydney, mug, "A", "6");
      const create = shipments["shipment.create"]({
        headers,
        payload: {
          data: {
            type: "shipments",
            attributes: { warehouseId: sydney.id, documentIds: ["A"] },
          },
        },
      });
      const { data } = yield* create;
      const params = { id: data.id };
      const lineId = first(data.attributes.lines).id;
      const { meta: wave } = yield* shipments["shipment.pick-list"]({
        payload: { meta: { ids: [data.id] } },
      });
      expect(Array.map(wave.tasks, (task) => amountOf(task.quantity))).toEqual(["6"]);
      const steps = yield* inOrder([
        shipments["shipment.update"]({
          params,
          payload: {
            data: {
              type: "shipments",
              id: data.id,
              attributes: { plannedOn: Option.some(day("2026-02-01")) },
              meta: { version: 1 },
            },
          },
        }),
        shipments["shipment.start"]({ params, ...about(2) }),
        shipments["shipment.pick"]({
          params,
          payload: {
            meta: { lines: [{ lineId, locationId: shelf, quantity: decimal("4") }], version: 3 },
          },
        }),
        shipments["shipment.pack"]({ params, ...about(4) }),
      ]);
      expect(storyOf(steps)).toEqual(["draft 2", "picking 3", "picking 4", "packed 5"]);
      const { meta: quoted } = yield* shipments["shipment.quote"]({ params });
      expect(Array.map(quoted.quotes, ({ price }) => show(price))).toEqual(["12 AUD"]);
      const sent = yield* inOrder([
        shipments["shipment.book"]({
          params,
          payload: { meta: { carrier: "post", service: "express", version: 5 } },
        }),
        shipments["shipment.ship"]({ params, ...about(6) }),
      ]);
      expect(storyOf(sent)).toEqual(["packed 6", "shipped 7"]);
      expect((yield* shipments["shipment.track"]({ params })).meta.status).toBe("in-transit");
      const { meta: note } = yield* shipments["shipment.delivery-note"]({ params });
      expect(amountOf(first(note.lines).outstanding)).toBe("2");
      const ended = yield* inOrder([
        shipments["shipment.deliver"]({ params, ...about(7) }),
        shipments["shipment.get"]({ params, query: {} }),
      ]);
      expect(storyOf(ended)).toEqual(["delivered 8", "delivered 8"]);
      const { data: rest } = yield* create;
      yield* shipments["shipment.cancel"]({
        params: { id: rest.id },
        payload: { meta: { reason: "Not today", version: 1 } },
      });
      const listed = yield* shipments["shipment.list"]({
        query: { documentId: "A", filter: Filter.eq("status", "delivered") },
      });
      expect(idsOf(listed.data)).toEqual([data.id]);
    }).pipe(inCompany),
  );

  it.effect("says what to replenish", () =>
    Effect.gen(function* () {
      const { replenishment } = (yield* clients).http;
      const { sydney, variantId } = yield* opened();
      const { data } = yield* replenishment["rule.create"]({
        headers,
        payload: {
          data: {
            type: "replenishment-rules",
            attributes: {
              warehouseId: sydney.id,
              variantId,
              policy: { _tag: "MinMax", min: decimal("5"), max: decimal("20") },
            },
          },
        },
      });
      const params = { id: data.id };
      const steps = yield* inOrder([
        replenishment["rule.update"]({
          params,
          payload: {
            data: {
              type: "replenishment-rules",
              id: data.id,
              attributes: { route: "make" },
              meta: { version: 1 },
            },
          },
        }),
        replenishment["rule.archive"]({ params, ...about(2) }),
        replenishment["rule.restore"]({ params, ...about(3) }),
      ]);
      expect(versionsOf(steps)).toEqual([2, 3, 4]);
      const signalled = yield* replenishment["rule.evaluate"]({ payload: { meta: {} } });
      expect(
        Array.map(signalled.data, ({ attributes }) =>
          amountOf({ amount: some(attributes.signal).quantity }),
        ),
      ).toEqual(["20"]);
      const got = yield* replenishment["rule.get"]({ params, query: {} });
      expect(got.data.meta?.version).toBe(5);
      const listed = yield* replenishment["rule.list"]({
        query: { filter: Filter.eq("route", "make") },
      });
      expect(idsOf(listed.data)).toEqual([data.id]);
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("inventory over RPC", (it) => {
  it.effect("sets up warehouses and their locations", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      expect(yield* rpc["warehouses.settings.get"]()).toEqual(Option.none());
      yield* rpc["warehouses.settings.configure"]({ valuation: { method: "average" } });
      expect(Option.isSome(yield* rpc["warehouses.settings.get"]())).toBe(true);
      const { id } = yield* rpc["warehouses.warehouse.create"]({ code: "SYD", name: "Sydney" });
      const steps = yield* inOrder([
        rpc["warehouses.warehouse.update"]({ id, input: { name: "Sydney West" }, version: 1 }),
        rpc["warehouses.warehouse.archive"]({ id, version: 2 }),
        rpc["warehouses.warehouse.restore"]({ id, version: 3 }),
        rpc["warehouses.warehouse.get"]({ id }),
      ]);
      expect(versionsIn(steps)).toEqual([2, 3, 4, 4]);
      const aisle = yield* rpc["warehouses.location.create"]({ warehouseId: id, code: "A" });
      const bin = yield* rpc["warehouses.location.create"]({ warehouseId: id, code: "A-1" });
      const moved = yield* inOrder([
        rpc["warehouses.location.move"]({
          id: bin.id,
          parentId: Option.some(aisle.id),
          version: 1,
        }),
        rpc["warehouses.location.update"]({ id: bin.id, input: { isPickable: false }, version: 2 }),
        rpc["warehouses.location.archive"]({ id: bin.id, version: 3 }),
        rpc["warehouses.location.restore"]({ id: bin.id, version: 4 }),
        rpc["warehouses.location.get"]({ id: bin.id }),
      ]);
      expect(versionsIn(moved)).toEqual([2, 3, 4, 5, 5]);
      const within = yield* rpc["warehouses.location.list"]({
        query: {},
        page: {},
        holding: { parentIds: [aisle.id] },
      });
      expect(idsOf(within.items)).toEqual([bin.id]);
      const all = yield* rpc["warehouses.warehouse.list"]({ query: {}, page: {} });
      expect(idsOf(all.items)).toEqual([id]);
    }).pipe(inCompany),
  );

  it.effect("posts, takes back, traces and sets aside stock", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { sydney, companyId } = yield* opened();
      const { variantId } = yield* newProduct("Tin", {
        tracking: { mode: "lot", hasExpiry: false },
      });
      const lot = yield* rpc["inventory.lot.register"]({ variantId, code: "L-1" });
      const known = yield* rpc["inventory.lot.update"]({
        id: lot.id,
        input: { supplierReference: Option.some("K-9") },
        version: 1,
      });
      expect(known.audit.version).toBe(2);
      const line = {
        variantId,
        from: outside("supplier"),
        to: inside(sydney),
        unitCost: money("4"),
        quantity: quantity("5"),
      };
      const posting = yield* rpc["inventory.stock.post"]({
        companyId,
        kind: "receipt",
        lines: [{ ...line, lotId: lot.id }],
      });
      const extra = yield* rpc["inventory.stock.post"]({
        companyId,
        kind: "receipt",
        lines: [{ ...line, lot: { code: "L-2" } }],
      });
      yield* rpc["inventory.stock.reverse"]({ postingId: extra.id });
      const moves = yield* rpc["inventory.stock.moves"]({
        query: {},
        page: {},
        holding: { lotIds: [lot.id] },
      });
      expect(idsOf(moves.items)).toEqual(idsOf(posting.moves));
      const levels = yield* rpc["inventory.stock.levels"]({
        query: { eq: { variantId, isEmpty: false } },
        page: {},
      });
      expect(levels.items).toHaveLength(1);
      const requested = yield* rpc["inventory.reservation.request"]({
        companyId,
        demand: "sales-order",
        documentId: "A",
        lines: [{ lineId: "1", variantId, quantity: quantity("3"), warehouseId: sydney.id }],
      });
      const { id } = first(requested);
      yield* rpc["inventory.reservation.allocate"]({
        companyId,
        warehouseId: sydney.id,
        variantIds: [variantId],
      });
      expect((yield* rpc["inventory.reservation.get"]({ id })).isShort).toBe(false);
      const expected = yield* rpc["inventory.arrival.expect"]({
        companyId,
        supply: "purchase-order",
        documentId: "PO-1",
        lines: [{ lineId: "1", variantId, quantity: quantity("4"), warehouseId: sydney.id }],
      });
      const arriving = yield* rpc["inventory.arrival.list"]({ query: {}, page: {} });
      expect(idsOf(arriving.items)).toEqual(idsOf(expected));
      const available = yield* rpc["inventory.stock.availability"]({
        companyId,
        variantIds: [variantId],
      });
      expect(amountOf({ amount: first(available).projected })).toBe("6");
      const held = yield* rpc["inventory.stock.as-of"]({ companyId, variantIds: [variantId] });
      expect(held).toHaveLength(1);
      yield* rpc["inventory.reservation.release"]({
        companyId,
        demand: "sales-order",
        documentId: "A",
      });
      const released = yield* rpc["inventory.reservation.list"]({
        query: { eq: { status: "released" } },
        page: {},
      });
      expect(idsOf(released.items)).toEqual([id]);
      const trace = yield* rpc["inventory.lot.trace"]({ id: lot.id, direction: "backward" });
      expect(idsOf(trace.lots)).toEqual([lot.id]);
      const lots = yield* rpc["inventory.lot.list"]({ query: { eq: { code: "L-1" } }, page: {} });
      expect(idsOf(lots.items)).toEqual([lot.id]);
      expect((yield* rpc["inventory.lot.get"]({ id: lot.id })).code).toBe("L-1");
    }).pipe(inCompany),
  );

  it.effect("values stock", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { sydney, mug, companyId, variantId } = yield* opened();
      const { id, moves } = yield* receive(sydney, mug, "10");
      yield* rpc["stock-valuation.valuation.land"]({
        companyId,
        postingIds: [id],
        cost: money("5"),
        basis: "quantity",
      });
      const entries = yield* rpc["stock-valuation.valuation.entries"]({
        query: { eq: { kind: "in" } },
        page: {},
        holding: { moveIds: [first(moves).id] },
      });
      expect(entries.items).toHaveLength(1);
      const standard = yield* rpc["stock-valuation.valuation.set-standard"]({
        companyId,
        variantId,
        cost: money("3"),
      });
      const revalued = yield* rpc["stock-valuation.valuation.revalue"]({
        companyId,
        method: "standard",
        reason: "New policy",
      });
      expect(revalued).toBe(1);
      const { total } = yield* rpc["stock-valuation.valuation.report"]({ companyId });
      expect(amountOf({ amount: total })).toBe("30");
      const costs = yield* rpc["stock-valuation.valuation.costs"]({ query: {}, page: {} });
      expect(idsOf(costs.items)).toEqual([standard.id]);
    }).pipe(inCompany),
  );

  it.effect("receives goods and moves them between warehouses", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { sydney, variantId } = yield* opened();
      const perth = yield* newWarehouse("PER");
      const input = {
        warehouseId: sydney.id,
        lines: [{ variantId, quantity: quantity("6"), outcome: "held", unitCost: money("4") }],
      } as const;
      const { id, lines } = yield* rpc["stock-documents.receipt.create"](input);
      const lineId = first(lines).id;
      const steps = yield* inOrder([
        rpc["stock-documents.receipt.update"]({
          id,
          input: { reference: Option.some("DN-1") },
          version: 1,
        }),
        rpc["stock-documents.receipt.post"]({ id, version: 2 }),
        rpc["stock-documents.receipt.inspect"]({
          id,
          input: { lines: [{ lineId, accepted: decimal("6") }] },
          version: 3,
        }),
        rpc["stock-documents.receipt.get"]({ id }),
      ]);
      expect(statesOf(steps)).toEqual(["draft 2", "posted 3", "posted 4", "posted 4"]);
      const other = yield* rpc["stock-documents.receipt.create"](input);
      yield* rpc["stock-documents.receipt.cancel"]({ id: other.id, reason: "Twice", version: 1 });
      const receipts = yield* rpc["stock-documents.receipt.list"]({
        query: { eq: { status: "cancelled" } },
        page: {},
      });
      expect(idsOf(receipts.items)).toEqual([other.id]);

      const between = {
        fromWarehouseId: sydney.id,
        toWarehouseId: perth.id,
        lines: [{ variantId, quantity: quantity("4") }],
      };
      const transfer = yield* rpc["stock-documents.transfer.create"](between);
      const on = first(transfer.lines).id;
      const sent = yield* inOrder([
        rpc["stock-documents.transfer.update"]({
          id: transfer.id,
          input: { expectedOn: Option.some(day("2026-02-01")) },
          version: 1,
        }),
        rpc["stock-documents.transfer.confirm"]({ id: transfer.id, version: 2 }),
        rpc["stock-documents.transfer.ship"]({ id: transfer.id, version: 3 }),
        rpc["stock-documents.transfer.receive"]({
          id: transfer.id,
          input: { lines: [{ lineId: on, received: decimal("4") }] },
          version: 4,
        }),
        rpc["stock-documents.transfer.get"]({ id: transfer.id }),
      ]);
      expect(statesOf(sent)).toEqual([
        "draft 2",
        "confirmed 3",
        "in-transit 4",
        "received 5",
        "received 5",
      ]);
      const closing = rpc["stock-documents.transfer.close"]({ id: transfer.id, version: 5 });
      expect((yield* Effect.flip(closing))._tag).toBe("InvalidTransition");
      const spare = yield* rpc["stock-documents.transfer.create"](between);
      yield* rpc["stock-documents.transfer.cancel"]({ id: spare.id, reason: "Not needed" });
      const transfers = yield* rpc["stock-documents.transfer.list"]({
        query: { eq: { status: "cancelled" } },
        page: {},
      });
      expect(idsOf(transfers.items)).toEqual([spare.id]);
    }).pipe(inCompany),
  );

  it.effect("puts stock right", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { sydney, mug, variantId, shelf } = yield* opened();
      yield* receive(sydney, mug, "10");
      const input = {
        warehouseId: sydney.id,
        reason: "damaged",
        lines: [{ locationId: shelf, variantId, change: quantity("-2") }],
      };
      const { id } = yield* rpc["stock-documents.adjustment.create"](input);
      const steps = yield* inOrder([
        rpc["stock-documents.adjustment.update"]({
          id,
          input: { notes: Option.some("A dropped box") },
          version: 1,
        }),
        rpc["stock-documents.adjustment.submit"]({ id, comment: "Broken", version: 2 }),
        rpc["stock-documents.adjustment.get"]({ id }),
      ]);
      expect(statesOf(steps)).toEqual(["draft 2", "posted 3", "posted 3"]);
      const other = yield* rpc["stock-documents.adjustment.create"](input);
      yield* rpc["stock-documents.adjustment.cancel"]({ id: other.id, version: 1 });
      const adjustments = yield* rpc["stock-documents.adjustment.list"]({
        query: { eq: { status: "cancelled" } },
        page: {},
      });
      expect(idsOf(adjustments.items)).toEqual([other.id]);

      const cycle = { warehouseId: sydney.id, every: { a: 7, b: 30, c: 90 } };
      const stocktake = some(yield* rpc["stock-documents.stocktake.open-due"](cycle));
      const counted = yield* inOrder([
        rpc["stock-documents.stocktake.count"]({
          id: stocktake.id,
          input: { lines: [{ locationId: shelf, variantId, quantity: quantity("7") }] },
          version: 1,
        }),
        rpc["stock-documents.stocktake.submit"]({
          id: stocktake.id,
          input: { leaveUncounted: true },
          version: 2,
        }),
        rpc["stock-documents.stocktake.get"]({ id: stocktake.id }),
      ]);
      expect(statesOf(counted)).toEqual(["counting 2", "posted 3", "posted 3"]);
      const again = yield* rpc["stock-documents.stocktake.open"]({ warehouseId: sydney.id });
      yield* rpc["stock-documents.stocktake.cancel"]({ id: again.id, version: 1 });
      const stocktakes = yield* rpc["stock-documents.stocktake.list"]({
        query: { eq: { status: "cancelled" } },
        page: {},
      });
      expect(idsOf(stocktakes.items)).toEqual([again.id]);
    }).pipe(inCompany),
  );

  it.effect("ships what was promised", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { sydney, mug, shelf } = yield* opened();
      yield* receive(sydney, mug, "10");
      yield* need(sydney, mug, "A", "6");
      const input = { warehouseId: sydney.id, documentIds: ["A"] } as const;
      const { id, lines } = yield* rpc["shipments.shipment.create"](input);
      const lineId = first(lines).id;
      const { tasks } = yield* rpc["shipments.shipment.pick-list"]({ ids: [id] });
      expect(tasks).toHaveLength(1);
      const steps = yield* inOrder([
        rpc["shipments.shipment.update"]({
          id,
          input: { plannedOn: Option.some(day("2026-02-01")) },
          version: 1,
        }),
        rpc["shipments.shipment.start"]({ id, version: 2 }),
        rpc["shipments.shipment.pick"]({
          id,
          input: { lines: [{ lineId, locationId: shelf, quantity: decimal("4") }] },
          version: 3,
        }),
        rpc["shipments.shipment.pack"]({ id, version: 4 }),
      ]);
      expect(statesOf(steps)).toEqual(["draft 2", "picking 3", "picking 4", "packed 5"]);
      const quotes = yield* rpc["shipments.shipment.quote"]({ id });
      expect(Array.map(quotes, ({ price }) => show(price))).toEqual(["12 AUD"]);
      const sent = yield* inOrder([
        rpc["shipments.shipment.book"]({
          id,
          input: { carrier: "post", service: "express" },
          version: 5,
        }),
        rpc["shipments.shipment.ship"]({ id, version: 6 }),
      ]);
      expect(statesOf(sent)).toEqual(["packed 6", "shipped 7"]);
      expect((yield* rpc["shipments.shipment.track"]({ id })).status).toBe("in-transit");
      const note = yield* rpc["shipments.shipment.delivery-note"]({ id });
      expect(amountOf(first(note.lines).outstanding)).toBe("2");
      yield* rpc["shipments.shipment.deliver"]({ id, version: 7 });
      expect((yield* rpc["shipments.shipment.get"]({ id })).status).toBe("delivered");
      const rest = yield* rpc["shipments.shipment.create"](input);
      yield* rpc["shipments.shipment.cancel"]({ id: rest.id, reason: "Not today", version: 1 });
      const listed = yield* rpc["shipments.shipment.list"]({
        query: { eq: { status: "delivered" } },
        page: {},
        holding: { documentIds: ["A"] },
      });
      expect(idsOf(listed.items)).toEqual([id]);
    }).pipe(inCompany),
  );

  it.effect("says what to replenish", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      const { sydney, variantId } = yield* opened();
      const { id } = yield* rpc["replenishment.rule.create"]({
        warehouseId: sydney.id,
        variantId,
        policy: { _tag: "MinMax", min: decimal("5"), max: decimal("20") },
      });
      const steps = yield* inOrder([
        rpc["replenishment.rule.update"]({ id, input: { route: "make" }, version: 1 }),
        rpc["replenishment.rule.archive"]({ id, version: 2 }),
        rpc["replenishment.rule.restore"]({ id, version: 3 }),
      ]);
      expect(versionsIn(steps)).toEqual([2, 3, 4]);
      const signalled = yield* rpc["replenishment.rule.evaluate"]({});
      expect(idsOf(signalled)).toEqual([id]);
      expect((yield* rpc["replenishment.rule.get"]({ id })).audit.version).toBe(5);
      const listed = yield* rpc["replenishment.rule.list"]({
        query: { eq: { route: "make" } },
        page: {},
      });
      expect(idsOf(listed.items)).toEqual([id]);
    }).pipe(inCompany),
  );
});
