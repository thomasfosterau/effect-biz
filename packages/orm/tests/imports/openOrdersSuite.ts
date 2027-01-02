import { layer } from "@effect/vitest";
import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
import * as PurchaseOrderImporter from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderImporter";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as SalesOrderImporter from "@thomasfosterau/effect-biz/sales/SalesOrderImporter";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import { amountOf, configure, first, inCompany } from "../inventory/fixtures.ts";
import { moved, run, servicesOn, wrong } from "./goods.fixtures.ts";

const SOLD =
  "number,customer,orderedOn,currency,isTaxInclusive,warehouse,variant,description,quantity,unit,unitPrice,fulfilled,invoiced,isDropship";

const BOUGHT =
  "number,supplier,orderedOn,currency,warehouse,customer,variant,description,quantity,unit,unitPrice,discount,received,billed,expectedOn";

const opened = Effect.fnUntraced(function* () {
  yield* TestClock.adjust("20 days");
  yield* configure();
  yield* moved();
  yield* run(PartyImporter.NAME, "id,legalName", "C1,Cafe", "S1,Clay");
});

/** Bringing in the orders that another system did not finish, on one database. */
export const openOrdersSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`imports of open orders, ${name}`, (it) => {
    it.effect("leave only the rest of a sale to do, and come in once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* opened();
        const file = [
          SOLD,
          "SO-7,C1,1970-01-05,AUD,no,SYD,MUG,,6,,8,3,2,",
          "SO-7,,,,,,,Engraving,1,HUR,50,,,",
          "SO-8,C1,1970-01-06,AUD,yes,,MUG,,1,XBX,90,,,yes",
        ];
        expect(yield* run(SalesOrderImporter.NAME, ...file)).toMatchObject({ failed: 0 });
        yield* run(SalesOrderImporter.NAME, ...file);
        const orders = yield* SalesOrders.SalesOrders;
        expect((yield* orders.find({})).items).toHaveLength(2);

        const order = first((yield* orders.find({ formerNumbers: ["SO-7"] })).items);
        expect(order).toMatchObject({ pricedOn: "1970-01-05", isTaxInclusive: false });
        expect(Option.isSome(order.warehouseId)).toBe(true);
        expect(
          Array.map(order.lines, ({ parts }) =>
            Array.map(
              parts,
              ({ quantity, shipped }) => `${amountOf(quantity)}/${amountOf({ amount: shipped })}`,
            ),
          ),
        ).toEqual([["6/3"], ["1/0"]]);
        // What was shipped there and not invoiced is all that can be invoiced yet.
        yield* Invoicing.Invoicing.use((invoicing) => invoicing.request(order.id));
        const { invoiceRequests } = yield* orders.get(order.id);
        expect(
          Array.map(invoiceRequests, ({ status, charges }) => [
            status,
            ...Array.map(charges, ({ quantity }) => amountOf({ amount: quantity })),
          ]),
        ).toEqual([
          ["invoiced", "2"],
          ["requested", "1"],
        ]);

        const shipped = first((yield* orders.find({ formerNumbers: ["SO-8"] })).items);
        expect(first(shipped.lines)).toMatchObject({ kind: "dropship" });
      }).pipe(inCompany),
    );

    it.effect("leave only the rest of a purchase to come, and come in once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* opened();
        const file = [
          BOUGHT,
          "PO-3,S1,1970-01-05,AUD,SYD,,MUG,,2,XBX,48,10,1,1,1970-02-01",
          "PO-3,,,,,,,Design,1,HUR,50,,,,",
          "PO-4,S1,1970-01-05,AUD,,C1,MUG,,5,,4,,,,",
        ];
        expect(yield* run(PurchaseOrderImporter.NAME, ...file)).toMatchObject({ failed: 0 });
        yield* run(PurchaseOrderImporter.NAME, ...file);
        const orders = yield* PurchaseOrders.PurchaseOrders;
        expect((yield* orders.find({})).items).toHaveLength(2);

        const order = first((yield* orders.find({ formerNumbers: ["PO-3"] })).items);
        expect(order).toMatchObject({ status: "partially-received", orderedOn: "1970-01-05" });
        expect(
          Array.map(order.lines, ({ received, billed, billedAmount, expectedOn }) => [
            amountOf({ amount: received }),
            amountOf({ amount: billed }),
            amountOf(billedAmount),
            Option.getOrNull(expectedOn),
          ]),
        ).toEqual([
          ["1", "1", "43.2", "1970-02-01"],
          ["0", "0", "0", null],
        ]);
        const sent = first((yield* orders.find({ formerNumbers: ["PO-4"] })).items);
        expect(first(sent.lines)).toMatchObject({ kind: "dropship" });
      }).pipe(inCompany),
    );

    it.effect("say which column of which line can't be brought in", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* opened();
        expect(
          yield* wrong(
            SalesOrderImporter.NAME,
            SOLD,
            "SO-1,C1,1970-01-05,AUD,no,SYD,MUG,,6,,8,,,",
            "SO-1,C1,1970-01-05,AUD,no,SYD,PLATE,,2,,8,3,,",
            "SO-2,C9,1970-01-05,AUD,no,,MUG,,1,,8,,,",
            "SO-3,C1,1970-01-05,AUD,no,,,Engraving,1,,8,,,",
            "SO-4,C1,1970-01-05,AUD,no,,,,1,,8,,,",
            "SO-5,C1,1970-03-05,AUD,no,,MUG,,1,,8,,,",
          ),
        ).toEqual([
          [3, "fulfilled", "imports.invalid-value"],
          [4, "customer", "imports.unknown-reference"],
          [5, "unit", "imports.invalid-value"],
          [6, "variant", "imports.invalid-value"],
          [7, "orderedOn", "imports.invalid-value"],
        ]);
        expect(
          yield* wrong(
            PurchaseOrderImporter.NAME,
            BOUGHT,
            "PO-1,S1,1970-01-05,AUD,,,MUG,,6,,4,,,,",
            "PO-2,S1,1970-01-05,AUD,SYD,C1,MUG,,6,,4,,,,",
            "PO-5,S1,1970-01-05,AUD,SYD,,MUG,,6,,4,,,,",
            "PO-5,S1,1970-01-05,AUD,SYD,,MUG,,6,,4,120,,,",
          ),
        ).toEqual([
          [2, "", "purchasing.no-destination"],
          [3, "customer", "imports.invalid-value"],
          [5, "discount", "imports.invalid-value"],
        ]);
      }).pipe(inCompany),
    );
  });
