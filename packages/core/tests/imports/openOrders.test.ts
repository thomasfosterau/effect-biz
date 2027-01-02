import { layer } from "@effect/vitest";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as PurchaseOrderImporter from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderImporter";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as SalesOrderImporter from "@thomasfosterau/effect-biz/sales/SalesOrderImporter";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";
import { decimal, money, percent, quantity } from "../catalogue/fixtures.ts";
import { saved, wrongWith } from "../importing.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

const services = Layer.mergeAll(
  Layer.effect(
    Products.Products,
    Effect.map(implementationOf<Products.Service>("Products"), Products.Products.of),
  ),
  Layer.effect(
    SalesOrders.SalesOrders,
    Effect.map(implementationOf<SalesOrders.Service>("SalesOrders"), SalesOrders.SalesOrders.of),
  ),
  Layer.effect(
    PurchaseOrders.PurchaseOrders,
    Effect.map(
      implementationOf<PurchaseOrders.Service>("PurchaseOrders"),
      PurchaseOrders.PurchaseOrders.of,
    ),
  ),
).pipe(Layer.provideMerge(StandIn.layer));

const uuid = (last: number) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const [id, party, variant, place] = [uuid(1), uuid(2), uuid(3), uuid(4)] as const;

/** What both services answer: the order's id, or the products of a variant. */
const answer = { id, items: [{ baseUnit: "EA" }] };

const refusalOf = (
  importer: Importer.Importer,
  cells: Importer.Cells,
  how: Parameters<typeof saved>[2],
) =>
  Effect.map(Effect.flip(saved(importer, cells, { ...how, isNew: true })), (error) =>
    "issues" in error && globalThis.Array.isArray(error.issues) ? error.issues[0].path : error,
  );

layer(services)("importers of open orders", (it) => {
  it.effect("carry a sale over with its rows as its lines", () =>
    Effect.gen(function* () {
      const importer = yield* SalesOrderImporter.orders;
      const order = {
        number: "SO-7",
        customer: "C1",
        warehouse: "SYD",
        orderedOn: "2026-06-01",
        currency: "AUD",
        isTaxInclusive: "no",
        shouldShipComplete: "yes",
      };
      const ids = { customer: party, warehouse: place, "0.variant": variant };
      const cells = {
        ...order,
        "0.variant": "MUG",
        "0.quantity": "6",
        "0.unitPrice": "8",
        "0.fulfilled": "3",
        "0.invoiced": "2",
        "1.description": "Engraving",
        "1.quantity": "1",
        "1.unit": "HUR",
        "1.unitPrice": "50",
      };
      const made = yield* saved(importer, cells, { ids, answer, isNew: true });
      expect(made.asked).toEqual(["Products.find", "SalesOrders.carryOver"]);
      expect(made.given).toEqual([
        {
          customerId: party,
          warehouseId: place,
          formerNumber: "SO-7",
          orderedOn: "2026-06-01",
          currency: "AUD",
          isTaxInclusive: false,
          shouldShipComplete: true,
          lines: [
            {
              variantId: variant,
              quantity: quantity("6"),
              unitPrice: money("8"),
              fulfilled: decimal("3"),
              invoiced: decimal("2"),
            },
            {
              description: "Engraving",
              quantity: quantity("1", "HUR"),
              unitPrice: money("50"),
            },
          ],
        },
      ]);

      const { "1.unit": _, ...uncounted } = cells;
      expect(yield* refusalOf(importer, uncounted, { ids, answer })).toEqual(["1.unit"]);
      const { "1.description": _said, ...unsaid } = cells;
      expect(yield* refusalOf(importer, unsaid, { ids, answer })).toEqual(["1.variant"]);
      // Its product is archived.
      expect(yield* refusalOf(importer, cells, { ids, answer: { id, items: [] } })).toEqual([
        "0.variant",
      ]);
      expect(wrongWith(importer, { ...cells, "1.quantity": "0" })).toEqual(["1.quantity"]);
    }),
  );

  it.effect("carry a purchase over to the one place that it goes to", () =>
    Effect.gen(function* () {
      const importer = yield* PurchaseOrderImporter.orders;
      const order = {
        number: "PO-3",
        supplier: "S1",
        warehouse: "SYD",
        orderedOn: "2026-06-01",
        currency: "AUD",
        costCentre: "SHOP",
      };
      const line = {
        "0.variant": "MUG",
        "0.quantity": "2",
        "0.unit": "XBX",
        "0.unitPrice": "48",
        "0.discount": "10",
        "0.freight": "5",
        "0.expectedOn": "2026-07-01",
        "0.received": "1",
        "0.billed": "0.5",
      };
      const ids = { supplier: party, warehouse: place, "0.variant": variant };
      const made = yield* saved(importer, { ...order, ...line }, { ids, answer, isNew: true });
      const carried = {
        supplierId: party,
        deliverTo: { _tag: "Warehouse", warehouseId: place },
        formerNumber: "PO-3",
        orderedOn: "2026-06-01",
        currency: "AUD",
        costCentre: "SHOP",
        lines: [
          {
            variantId: variant,
            quantity: quantity("2", "XBX"),
            unitPrice: money("48"),
            discount: percent("10"),
            freight: money("5"),
            expectedOn: "2026-07-01",
            received: decimal("1"),
            billed: decimal("0.5"),
          },
        ],
      };
      expect(made.asked).toEqual(["PurchaseOrders.carryOver"]);
      expect(made.given).toEqual([carried]);

      const { warehouse: _, ...elsewhere } = { ...order, ...line, customer: "C1" };
      const sent = yield* saved(importer, elsewhere, {
        ids: { supplier: party, customer: place, "0.variant": variant },
        answer,
        isNew: true,
      });
      expect(sent.given).toEqual([{ ...carried, deliverTo: { _tag: "Customer", partyId: place } }]);
      expect(wrongWith(importer, { ...order, ...line, customer: "C1" })).toEqual(["customer"]);
    }),
  );
});
