/** Integration: inventory with sales, purchasing and the catalogue, through the events of each. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as CatalogueLink from "../../src/inventory/CatalogueLink.ts";
import * as IncomingStock from "@thomasfosterau/effect-biz/inventory/IncomingStock";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as Inventory from "../../src/inventory/Inventory.ts";
import * as InventorySubscriber from "../../src/inventory/InventorySubscriber.ts";
import * as PurchasingLink from "../../src/inventory/PurchasingLink.ts";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as PackingSlipDocuments from "@thomasfosterau/effect-biz/inventory/PackingSlipDocuments";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as SalesLink from "../../src/inventory/SalesLink.ts";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
import * as PurchaseOrderDocuments from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderDocuments";
import type * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import type * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
import type * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Purchasing from "../purchasing/fixtures.ts";
import * as Sales from "../sales/fixtures.ts";
import {
  amountOf,
  AUD,
  configure,
  day,
  decimal,
  first,
  handleAll,
  inCompany,
  inside,
  levelsOf,
  newWarehouse,
  outside,
  post,
  promisesOf,
  quantity,
  receive,
  servicesOver,
  some,
} from "./fixtures.ts";
import { sqlite } from "../databases.ts";
import { storesIn } from "./sql.ts";

const host = Layer.mergeAll(
  // Another one, which reads addresses off sales orders.
  Layer.fresh(Inventory.layer).pipe(Layer.provide(SalesLink.layerShippingAddresses)),
  SalesLink.layerShippedOrders,
  PurchasingLink.layerNeeds,
  PurchasingLink.layerDeliveryPlaces,
  CatalogueLink.layerUsage,
  CatalogueLink.layerCosts,
).pipe(Layer.provideMerge(servicesOver(storesIn(sqlite.database))));

const subscribers = Effect.all(
  [
    SalesLink.reserveOrders,
    SalesLink.recordFulfilment,
    SalesLink.recordDeliveries,
    SalesLink.receiveReturns,
    PurchasingLink.expectOrders,
    PurchasingLink.recordReceipts,
    InventorySubscriber.evaluateRules,
    PurchasingLink.requestPurchases,
  ],
  { concurrency: 1 },
);

/** Has every subscriber handle what was recorded, and what comes of that. */
const settle: Effect.Effect<
  void,
  Effect.Error<ReturnType<Subscriber.Subscriber["handle"]>>,
  Effect.Services<typeof subscribers> | Effect.Services<ReturnType<typeof handleAll>>
> = Effect.gen(function* () {
  const handled = yield* Effect.forEach(yield* subscribers, handleAll, { concurrency: 1 });
  if (Array.some(handled, Array.isReadonlyArrayNonEmpty)) yield* settle;
}).pipe(Effect.orDie);

/** Sydney, and a shop that sells mugs from it. */
const opened = Effect.fnUntraced(function* () {
  yield* configure();

  return { sydney: yield* newWarehouse("SYD"), ...(yield* Sales.newShop()) };
});

/** What was done of an order's parts: `"reserved/picked/shipped/delivered"`. */
const progressOf = Effect.fnUntraced(function* (id: SalesOrder.SalesOrderId) {
  const { lines } = yield* SalesOrders.SalesOrders.use((orders) => orders.get(id));

  return Array.flatMap(lines, ({ parts }) =>
    Array.map(parts, ({ reserved, picked, shipped, delivered }) =>
      Array.join(
        Array.map([reserved, picked, shipped, delivered], (amount) => amountOf({ amount })),
        "/",
      ),
    ),
  );
});

/** Ships what is set aside for an order, and gives the shipment. */
const shipAll = Effect.fnUntraced(function* (
  { id: warehouseId }: Parameters<typeof receive>[0],
  orderId: string,
) {
  const shipments = yield* Shipments.Shipments;
  const { id } = yield* shipments.create({ warehouseId, documentIds: [orderId] });
  yield* shipments.pick(id);
  yield* shipments.pack(id);
  return yield* shipments.ship(id);
});

layer(host, { buildPerTest: true })("inventory and sales", (it) => {
  it.effect("an order is picked short, ships in part, and the backorder follows", () =>
    Effect.gen(function* () {
      const { sydney, customerId, mug } = yield* opened();
      const shipments = yield* Shipments.Shipments;
      const orders = yield* SalesOrders.SalesOrders;
      yield* receive(sydney, mug, "4");
      const { id } = yield* Sales.newOrder([Sales.lineFor(mug, "6")], customerId);
      yield* settle;
      expect(yield* promisesOf(mug)).toEqual([`${id} 4+2`]);
      expect(yield* progressOf(id)).toEqual(["4/0/0/0"]);

      const draft = yield* shipments.create({ warehouseId: sydney.id, documentIds: [id] });
      expect(some(draft.shipTo).partyId).toBe(customerId);
      yield* shipments.pick(draft.id, {
        lines: [
          {
            lineId: first(draft.lines).id,
            locationId: sydney.defaults.stock,
            quantity: decimal("3"),
          },
        ],
      });
      yield* shipments.pack(draft.id);
      yield* shipments.ship(draft.id);
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["1/3/3/0"]);
      expect((yield* orders.get(id)).status).toBe("in-fulfilment");

      yield* receive(sydney, mug, "5");
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["3/3/3/0"]);
      const rest = yield* shipAll(sydney, id);
      yield* settle;
      yield* shipments.deliver(draft.id);
      yield* shipments.deliver(rest.id);
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["0/6/6/6"]);
      expect((yield* orders.get(id)).status).toBe("fulfilled");
      expect(yield* levelsOf(mug)).toEqual(["3 (0)"]);
    }).pipe(inCompany),
  );

  it.effect("what leaves, and what comes back, has the dimensions of the order's line", () =>
    Effect.gen(function* () {
      const { sydney, customerId, mug } = yield* opened();
      const returns = yield* SalesReturns.SalesReturns;
      const stock = yield* Stock.Stock;
      const { approval } = yield* Sales.Host;
      yield* Ref.set(approval, "approved");
      const project = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001");
      yield* receive(sydney, mug, "9");
      const { id, lines } = yield* Sales.newOrder(
        [{ ...Sales.lineFor(mug, "2"), dimensions: { project } }, Sales.lineFor(mug, "3")],
        customerId,
      );
      yield* settle;
      yield* shipAll(sydney, id);
      yield* settle;
      const asked = yield* returns.request({
        orderId: id,
        lines: [
          {
            lineId: first(lines).id,
            quantity: decimal("1"),
            reason: "damaged",
            disposition: "restock",
          },
        ],
      });
      yield* returns.approve(asked.id);
      yield* returns.receive(asked.id, {
        lines: [{ id: first(asked.lines).id, quantity: decimal("1") }],
      });
      yield* settle;
      const { items } = yield* stock.moves({ sort: [{ field: "id" }] });
      expect(
        Array.map(items, ({ kind, quantity: moved, dimensions }) => [
          kind,
          amountOf(moved),
          Option.getOrNull(dimensions),
        ]),
      ).toEqual([
        ["receipt", "9", null],
        ["issue", "2", { project }],
        ["issue", "3", null],
        ["return", "1", { project }],
      ]);
    }).pipe(inCompany),
  );

  it.effect("a packing slip has the order's number, and the customer's own", () =>
    Effect.gen(function* () {
      const { customerId, mug } = yield* opened();
      const { find } = yield* PackingSlipDocuments.ShippedOrders;
      const order = yield* Sales.newOrder([Sales.lineFor(mug)], customerId, {
        customerReference: "PO 77",
      });
      expect(yield* find(order.id)).toEqual(
        Option.some({ number: order.number, customerReference: Option.some("PO 77") }),
      );
      expect([yield* find("an order of no one's"), yield* find(customerId)]).toEqual([
        Option.none(),
        Option.none(),
      ]);
    }).pipe(inCompany),
  );

  it.effect("a hold, a smaller amount and a cancellation each free what was set aside", () =>
    Effect.gen(function* () {
      const { sydney, customerId, mug } = yield* opened();
      const orders = yield* SalesOrders.SalesOrders;
      const { approval } = yield* Sales.Host;
      yield* Ref.set(approval, "approved");
      yield* receive(sydney, mug, "6");
      const { id } = yield* Sales.newOrder([Sales.lineFor(mug, "4")], customerId);
      const next = yield* Sales.newOrder([Sales.lineFor(mug, "5")], customerId);
      yield* settle;
      expect(yield* progressOf(next.id)).toEqual(["2/0/0/0"]);
      const { holds } = yield* orders.placeHold(id, "Asked us to wait");
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["0/0/0/0"]);
      expect(yield* progressOf(next.id)).toEqual(["5/0/0/0"]);
      yield* orders.releaseHold(id, first(holds).id);
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["1/0/0/0"]);
      yield* orders.amend(next.id, {
        reason: "Fewer",
        lines: [{ lineId: first(next.lines).id, quantity: quantity("3") }],
      });
      yield* settle;
      expect(yield* progressOf(next.id)).toEqual(["3/0/0/0"]);
      expect(yield* progressOf(id)).toEqual(["3/0/0/0"]);
      yield* orders.cancel(next.id);
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["4/0/0/0"]);
      expect(yield* levelsOf(mug)).toEqual(["6 (4)"]);
    }).pipe(inCompany),
  );

  it.effect("a kit ships its components, which come back to where they belong", () =>
    Effect.gen(function* () {
      const { sydney, customerId, mug, price } = yield* opened();
      const returns = yield* SalesReturns.SalesReturns;
      const { approval } = yield* Sales.Host;
      yield* Ref.set(approval, "approved");
      const receipts = yield* Receipts.Receipts;
      const till = yield* Sales.newProduct("Till", price("99"), {
        tracking: { mode: "serial", hasExpiry: false },
      });
      const box = yield* Sales.newProduct("Gift box", price("25"), {
        packs: [],
        kit: {
          components: [{ choices: [{ variantId: mug.variantId, quantity: quantity("2") }] }],
          pricing: { _tag: "Listed" },
        },
      });
      yield* receive(sydney, mug, "7");
      yield* receive(sydney, till, "1", "50", { lot: { code: "T-1" } });
      const { id, lines } = yield* Sales.newOrder(
        [Sales.lineFor(box, "3"), Sales.lineFor(till), Sales.hoursOf("1")],
        customerId,
      );
      yield* settle;
      yield* shipAll(sydney, id);
      yield* settle;
      expect(yield* progressOf(id)).toEqual(["0/6/6/0", "0/1/1/0", "0/0/0/0"]);

      const back = Effect.fnUntraced(function* (
        index: number,
        disposition: "restock" | "scrap" | "repair",
      ) {
        const { id: lineId } = Purchasing.at({ lines }, index);
        const asked = yield* returns.request({
          orderId: id,
          lines: [{ lineId, quantity: decimal("1"), reason: "damaged", disposition }],
        });
        yield* returns.approve(asked.id);
        yield* returns.receive(asked.id, {
          lines: [{ id: first(asked.lines).id, quantity: decimal("1") }],
        });
        yield* settle;
      });
      yield* back(0, "restock");
      expect(yield* levelsOf(mug)).toEqual(["3 (0)"]);
      yield* back(0, "scrap");
      yield* back(0, "repair");
      expect(yield* levelsOf(mug)).toEqual(["2 (0)", "2 (0)", "3 (0)"]);
      yield* back(1, "restock");
      const { items } = yield* receipts.find({ eq: { status: "draft" } });
      expect(first(first(items).lines).variantId).toBe(till.variantId);
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("inventory and purchasing", (it) => {
  it.effect("an order is on its way until it comes, and is told what was found of it", () =>
    Effect.gen(function* () {
      yield* configure();
      const sydney = yield* newWarehouse("SYD");
      const { clay, nib } = yield* Purchasing.newRange();
      const arrivals = yield* Arrivals.Arrivals;
      const orders = yield* PurchaseOrders.PurchaseOrders;
      const receipts = yield* Receipts.Receipts;
      const { id } = yield* Purchasing.sentOrder(clay, [Purchasing.lineFor(nib, "2", "DZN")], {
        deliverTo: { _tag: "Warehouse", warehouseId: sydney.id },
      });
      yield* settle;
      const coming = Effect.map(
        arrivals.find({ eq: { variantId: nib.variantId } }),
        ({ items }) => ({
          open: amountOf({ amount: IncomingStock.openOf(first(items)) }),
          cost: amountOf(some(first(items).unitCost)),
        }),
      );
      expect(yield* coming).toEqual({ open: "24", cost: "2" });

      const origin = { kind: "purchase-order", id } as const;
      const all = yield* receipts.create({ warehouseId: sydney.id, origin });
      const { sourceLineId, variantId } = first(all.lines);
      const line = { sourceLineId: some(sourceLineId), variantId };
      yield* receipts.update(all.id, {
        lines: [
          { ...line, quantity: quantity("1", "DZN") },
          { ...line, quantity: quantity("6"), outcome: "held" },
          { ...line, quantity: quantity("6"), outcome: "rejected", reason: "bent" },
        ],
      });
      const posted = yield* receipts.post(all.id);
      yield* settle;
      const tally = Effect.map(orders.get(id), ({ lines }) => {
        const { received, held, rejected } = first(lines);
        return Array.map([received, held, rejected], (amount) => amountOf({ amount }));
      });
      expect(yield* tally).toEqual(["1", "0.5", "0.5"]);
      expect((yield* coming).open).toBe("6");
      const inspect = (accepted: string) =>
        receipts.inspect(all.id, {
          lines: [{ lineId: Purchasing.at(posted, 1).id, accepted: decimal(accepted) }],
        });
      yield* inspect("2");
      yield* inspect("4");
      yield* settle;
      expect(yield* tally).toEqual(["1.5", "0", "0.5"]);
      yield* orders.cancel(id);
      yield* settle;
      expect((yield* coming).open).toBe("0");
    }).pipe(inCompany),
  );

  it.effect(
    "goods sent back to the supplier leave the stock with their return, or not at all",
    () =>
      Effect.gen(function* () {
        yield* configure();
        const sydney = yield* newWarehouse("SYD");
        const { clay, mug } = yield* Purchasing.newRange();
        const till = yield* Sales.newProduct("Till", Option.none(), {
          tracking: { mode: "serial", hasExpiry: false },
        });
        const receipts = yield* Receipts.Receipts;
        const returns = yield* PurchaseReturns.PurchaseReturns;
        const stock = yield* Stock.Stock;
        const order = yield* Purchasing.sentOrder(
          clay,
          [
            Purchasing.lineFor(mug, "10"),
            { ...Purchasing.lineFor(till), unitPrice: Purchasing.money("50") },
          ],
          { deliverTo: { _tag: "Warehouse", warehouseId: sydney.id } },
        );
        yield* settle;
        const [mugs, tills] = [Purchasing.at(order, 0), Purchasing.at(order, 1)];
        const receipt = yield* receipts.create({
          warehouseId: sydney.id,
          origin: { kind: "purchase-order", id: order.id },
          lines: [
            { sourceLineId: mugs.id, variantId: mug.variantId, quantity: quantity("10") },
            {
              sourceLineId: tills.id,
              variantId: till.variantId,
              quantity: quantity("1"),
              lot: { code: "T-1" },
            },
          ],
        });
        yield* receipts.post(receipt.id);
        yield* settle;

        const back = (line: Partial<PurchaseReturn.LineInput>, place: PurchaseOrder.OrderLine) =>
          returns.create({
            orderId: order.id,
            lines: [{ lineId: place.id, quantity: quantity("1"), reason: "broken", ...line }],
          });
        const { id } = yield* back({ quantity: quantity("4") }, mugs);
        expect(yield* levelsOf(mug)).toEqual(["10 (0)"]);
        yield* returns.send(id);
        expect(yield* levelsOf(mug)).toEqual(["6 (0)"]);
        const { items } = yield* stock.moves({ sourceIds: [id] });
        expect(
          yield* Purchasing.refusalOf(stock.reverse({ postingId: first(items).postingId })),
        ).toBe("inventory.posted-by-document");

        // Three of the six that are left went elsewhere.
        yield* post("scrap", [
          {
            variantId: mug.variantId,
            quantity: quantity("3"),
            from: inside(sydney),
            to: outside("adjustment"),
          },
        ]);
        const tooMany = yield* back({ quantity: quantity("5") }, mugs);
        expect(yield* Purchasing.refusalOf(returns.send(tooMany.id))).toBe(
          "inventory.insufficient-stock",
        );
        expect((yield* returns.get(tooMany.id)).status).toBe("draft");
        const nowhere = yield* back({ locationId: "shelf" }, mugs);
        expect(yield* Purchasing.refusalOf(returns.send(nowhere.id))).toBe("ValidationError");
        expect(yield* levelsOf(mug)).toEqual(["3 (0)"]);

        const which = yield* back({ lot: "T-1" }, tills);
        yield* returns.send(which.id);
        expect(yield* levelsOf(till)).toEqual([]);
      }).pipe(inCompany),
  );

  it.effect("what runs low is suggested to buyers, and asked for by a planning run", () =>
    Effect.gen(function* () {
      yield* configure();
      const sydney = yield* newWarehouse("SYD");
      const { mug, nib } = yield* Purchasing.newRange();
      const rules = yield* ReplenishmentRules.ReplenishmentRules;
      const suggestions = yield* Replenishment.Replenishment;
      const { needs } = yield* ReplenishmentWorkflow.ReplenishmentNeeds;
      const rule = {
        warehouseId: sydney.id,
        policy: { _tag: "MinMax", min: decimal("5"), max: decimal("20") },
      } as const;
      yield* rules.create({ ...rule, variantId: mug.variantId });
      yield* rules.create({ ...rule, variantId: nib.variantId, route: "make" });
      yield* settle;
      const { items } = yield* suggestions.find({});
      expect(items).toHaveLength(1);
      expect(first(items)).toMatchObject({ variantId: mug.variantId, warehouseId: sydney.id });
      const needed = yield* needs(yield* Tenancy.currentCompany, "replenishment");
      expect(Array.map(needed, (each) => amountOf(each.quantity))).toEqual(["20"]);
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("inventory and the catalogue", (it) => {
  it.effect("says what is free, whether it ever moved, and what it cost", () =>
    Effect.gen(function* () {
      const { sydney, customerId, mug, price } = yield* opened();
      const usage = yield* InventoryUsage.InventoryUsage;
      const { costs } = yield* ProductCosts.ProductCosts;
      const cup = yield* Sales.newProduct("Cup", price("9"));
      yield* receive(sydney, mug, "5", "3");
      yield* receive(yield* newWarehouse("MEL"), mug, "2", "3");
      yield* Sales.newOrder([Sales.lineFor(mug, "1")], customerId, { warehouseId: sydney.id });
      yield* settle;
      const both = [mug.variantId, cup.variantId];
      const free = yield* usage.available(both);
      expect(
        Option.map(HashMap.get(free, mug.variantId), (amount) => amountOf({ amount })),
      ).toEqual(Option.some("6"));
      expect(yield* usage.hasStock([cup.variantId])).toBe(false);
      expect(yield* usage.hasStock(both)).toBe(true);
      const on = day("2026-03-01");
      const inAud = yield* costs({ variantIds: both, currency: AUD, on });
      expect(Option.map(HashMap.get(inAud, mug.variantId), amountOf)).toEqual(Option.some("3"));
      expect(HashMap.size(inAud)).toBe(1);
      const inUsd = yield* costs({ variantIds: both, currency: Currency.make("USD"), on });
      expect(Option.map(HashMap.get(inUsd, mug.variantId), amountOf)).toEqual(Option.some("2"));
      const inEur = yield* costs({ variantIds: both, currency: Currency.make("EUR"), on });
      expect(HashMap.size(inEur)).toBe(0);
    }).pipe(inCompany),
  );
});

layer(host, { buildPerTest: true })("where a printed purchase order goes", (it) => {
  it.effect("is the company's own warehouse, by its name", () =>
    Effect.gen(function* () {
      const { id, companyId } = yield* newWarehouse("SYD");
      const places = yield* PurchaseOrderDocuments.DeliveryPlaces;
      const nameOf = (owner: Tenancy.CompanyId, warehouseId: string) =>
        Effect.map(
          places.find(owner, { _tag: "Warehouse", warehouseId }),
          Option.map(({ name }) => name),
        );
      expect(yield* nameOf(companyId, id)).toEqual(Option.some("Warehouse SYD"));
      const other = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000ff");
      expect(yield* nameOf(other, id)).toEqual(Option.none());
      expect(yield* nameOf(companyId, other)).toEqual(Option.none());
      expect(yield* nameOf(companyId, "dock")).toEqual(Option.none());
    }).pipe(inCompany),
  );
});
