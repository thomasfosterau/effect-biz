import { layer } from "@effect/vitest";
import type * as Lot from "@thomasfosterau/effect-biz/inventory/Lot";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import type * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import * as WorkOrderEvent from "@thomasfosterau/effect-biz/manufacturing/WorkOrderEvent";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import { expect } from "vite-plus/test";
import { percent } from "../../../core/tests/catalogue/fixtures.ts";
import type { On } from "../databases.ts";
import {
  amountOf,
  day,
  decimal,
  first,
  inside,
  levelsOf,
  money,
  need,
  newProduct,
  outside,
  post,
  promisesOf,
  quantity,
  receive,
  refusalOf,
  show,
  some,
  takeEvents,
  worthOf,
} from "../inventory/fixtures.ts";
import { asLee } from "../sales/fixtures.ts";
import { newMade } from "./fixtures.ts";
import { billFor, expectedOf, inCompany, newTable, servicesOn } from "./orderFixtures.ts";

/** Plans and releases an order, as Lee, who may do nothing with the stock. */
const released = Effect.fnUntraced(function* (
  input: Pick<WorkOrder.CreateInput, "variantId" | "warehouseId"> & { readonly amount: string },
) {
  const orders = yield* WorkOrders.WorkOrders;
  const { amount, ...rest } = input;
  const { id } = yield* orders
    .create({ ...rest, quantity: quantity(amount), startsOn: day("1970-01-05") })
    .pipe(asLee);
  const order = yield* orders.release(id).pipe(asLee);
  const { components, byProducts } = some(order.plan);

  const idIn =
    (lines: ReadonlyArray<Pick<WorkOrder.Component, "id" | "variantId">>) =>
    ({ variantId }: { readonly variantId: string }) =>
      some(Array.findFirst(lines, (each) => each.variantId === variantId)).id;

  return {
    id,
    /** The line of the plan that takes a variant. */
    lineOf: idIn(components),
    /** The line of the plan that a variant comes of. */
    byProductOf: idIn(byProducts),
  };
});

/** How much was done of each line of an order, in the order that it began. */
const doneIn = ({ progress }: WorkOrder.WorkOrder) => {
  const { components, operations, made, scrapped, byProducts } = some(progress);
  return {
    components: Array.map(components, ({ quantity: taken }) => show(taken)),
    operations: Array.map(
      operations,
      ({ code, minutes }) => `${code} ${amountOf({ amount: minutes })}`,
    ),
    made: show(made),
    scrapped: show(scrapped),
    byProducts: Array.map(byProducts, ({ quantity: came }) => show(came)),
  };
};

/** Every rule of doing the work of stored orders, on one database. */
export const workDoneSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(servicesOn(database), { buildPerTest: true })(`the work of orders, ${name}`, (it) => {
    it.effect(
      "takes what it reserved, and puts away what it made at what that was to cost",
      (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const orders = yield* WorkOrders.WorkOrders;
          const { warehouse, table, top, leg, screw, sawdust } = yield* newTable();
          yield* receive(warehouse, leg, "50");
          yield* receive(warehouse, top, "10");
          yield* receive(warehouse, screw, "30");
          const { id, lineOf, byProductOf } = yield* released({
            variantId: table,
            warehouseId: warehouse.id,
            amount: "10",
          });
          const begun = yield* orders
            .consume(id, { lines: [{ lineId: lineOf(leg), quantity: quantity("8") }] })
            .pipe(asLee);
          expect(begun.status).toBe("in-progress");
          expect([yield* levelsOf(leg), yield* promisesOf(leg)]).toEqual([
            ["42 (32)"],
            [`${id} 32+0 partially-fulfilled`],
          ]);

          yield* orders.report(id, { operation: "CUT", minutes: decimal("480") }).pipe(asLee);
          yield* orders.report(id, { operation: "CUT", minutes: decimal("-30") }).pipe(asLee);

          // Four tables use 16 legs, of which 8 were taken, and 8.8 screws.
          const some4 = yield* orders
            .produce(id, { lines: [{ quantity: quantity("4") }], takesComponents: true })
            .pipe(asLee);
          expect(doneIn(some4)).toEqual({
            components: ["16 EA", "4 EA", "9 EA", "4 EA"],
            operations: ["CUT 450"],
            made: "4 EA",
            scrapped: "0 EA",
            byProducts: [],
          });
          // One of the last six is no good, yet used as much.
          const all = yield* orders
            .produce(id, {
              lines: [{ quantity: quantity("5") }],
              scrapped: quantity("1"),
              byProducts: [{ lineId: byProductOf(sawdust), quantity: quantity("18") }],
              takesComponents: true,
            })
            .pipe(asLee);
          expect(doneIn(all)).toEqual({
            components: ["40 EA", "10 EA", "22 EA", "10 EA"],
            operations: ["CUT 450"],
            made: "9 EA",
            scrapped: "1 EA",
            byProducts: ["18 EA"],
          });
          expect([
            yield* levelsOf(leg),
            yield* levelsOf(top),
            yield* levelsOf(screw),
            yield* levelsOf({ variantId: table }),
            yield* levelsOf(sawdust),
            yield* promisesOf(leg),
            yield* expectedOf(table),
          ]).toEqual([
            ["10 (0)"],
            [],
            ["8 (0)"],
            ["9 (0)"],
            ["18 (0)"],
            [`${id} 0+0 fulfilled`],
            ["1 on 1970-01-06"],
          ]);
          // A top, four legs, 2.2 screws and varnish at ten each, and work that costs nothing.
          expect([yield* worthOf({ variantId: table }), yield* worthOf(sawdust)]).toEqual([
            "9 worth 738",
            "18 worth 0",
          ]);

          const done = yield* orders.complete(id).pipe(asLee);
          expect([done.status, yield* expectedOf(table)]).toEqual([
            "completed",
            ["0 on 1970-01-06"],
          ]);
          // More went than was planned, and somebody forgot to say how long it took.
          yield* orders
            .consume(id, {
              lines: [
                {
                  lineId: lineOf(leg),
                  quantity: quantity("2"),
                  locationId: warehouse.defaults.stock,
                },
              ],
            })
            .pipe(asLee);
          const last = yield* orders
            .report(id, { operation: "ASSEMBLE", minutes: decimal("500") })
            .pipe(asLee);
          expect([last.status, first(doneIn(last).components), yield* levelsOf(leg)]).toEqual([
            "completed",
            "42 EA",
            ["8 (0)"],
          ]);
          expect([
            yield* refusalOf(orders.produce(id, { scrapped: quantity("1") })),
            yield* refusalOf(orders.cancel(id)),
            yield* refusalOf(orders.complete(id)),
          ]).toEqual(["InvalidTransition", "InvalidTransition", "InvalidTransition"]);
          expect(
            Array.map(yield* takeEvents(WorkOrderEvent), ({ type }) =>
              type.replace("manufacturing.work-order.", ""),
            ).toSorted(),
          ).toEqual([
            "completed",
            ...Array.replicate("consumed", 4),
            // The varnish that each half of the work used, which is never in stock.
            ...Array.replicate("cost-recorded", 2),
            "created",
            ...Array.replicate("produced", 2),
            "released",
            ...Array.replicate("reported", 3),
          ]);
        }).pipe(inCompany),
    );

    it.effect("takes nothing that it can't, and then changes nothing", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table, top, leg, screw } = yield* newTable();
        yield* receive(warehouse, leg, "40");
        yield* receive(warehouse, top, "10");
        yield* receive(warehouse, screw, "1");
        const { id, lineOf } = yield* released({
          variantId: table,
          warehouseId: warehouse.id,
          amount: "10",
        });
        const other = yield* released({ variantId: table, warehouseId: warehouse.id, amount: "1" });
        const legs = (amount: string) => ({
          lines: [{ lineId: lineOf(leg), quantity: quantity(amount) }],
        });
        expect([
          yield* refusalOf(orders.complete(id)),
          // There is one screw for the 22 that it needs.
          yield* refusalOf(orders.consume(id)),
          yield* refusalOf(
            orders.produce(id, { lines: [{ quantity: quantity("5") }], takesComponents: true }),
          ),
          yield* refusalOf(orders.consume(id, legs("41"))),
          yield* refusalOf(
            orders.consume(id, { lines: [{ lineId: other.lineOf(leg), quantity: quantity("1") }] }),
          ),
          yield* refusalOf(orders.report(id, { operation: "PAINT", minutes: decimal("1") })),
          yield* refusalOf(orders.report(id, { operation: "CUT", minutes: decimal("-1") })),
          yield* refusalOf(orders.produce(id, {})),
          yield* refusalOf(orders.consume(id, legs("1"), 1)),
        ]).toEqual([
          "InvalidTransition",
          "manufacturing.not-set-aside",
          "manufacturing.not-set-aside",
          "manufacturing.not-set-aside",
          "manufacturing.unknown-line",
          "manufacturing.unknown-operation",
          "manufacturing.minutes",
          "manufacturing.nothing-made",
          "ConcurrencyConflict",
        ]);
        const unchanged = yield* orders.get(id);
        expect([unchanged.status, unchanged.progress, yield* levelsOf(leg)]).toEqual([
          "released",
          Option.none(),
          ["40 (40)"],
        ]);

        // What it takes from elsewhere leaves what it had set aside to the next.
        yield* receive(warehouse, screw, "30");
        yield* orders.consume(id);
        expect([yield* refusalOf(orders.consume(id)), yield* promisesOf(screw)]).toEqual([
          "manufacturing.nothing-to-take",
          [`${id} 0+0 fulfilled`, `${other.id} 3+0`].toSorted(),
        ]);

        // What an order moved is not taken back behind its back.
        const stock = yield* Stock.Stock;
        const { items } = yield* stock.moves({ sourceIds: [id] });
        expect(yield* refusalOf(stock.reverse({ postingId: first(items).postingId }))).toBe(
          "inventory.posted-by-document",
        );
      }).pipe(inCompany),
    );

    it.effect("takes the lots that it is told to, and traces what came of them", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse } = yield* newTable();
        const tracking = { mode: "lot", hasExpiry: false } as const;
        const flour = yield* newProduct("Flour", { tracking });
        const bread = yield* newMade("Bread", { tracking });
        // Crumbs go back into the next loaf.
        const crumbs = yield* newProduct("Crumbs");
        yield* billFor(
          bread,
          [
            { variantId: flour.variantId, quantity: quantity("2") },
            { variantId: crumbs.variantId, quantity: quantity("1") },
          ],
          {
            byProducts: [
              { variantId: crumbs.variantId, quantity: quantity("1"), costShare: percent("10") },
            ],
          },
        );
        const lotOf = ({ moves }: StockMove.Posting): Lot.LotId => some(first(moves).lotId);
        const old = lotOf(yield* receive(warehouse, flour, "6", "4", { lot: { code: "F-1" } }));
        const fresh = lotOf(yield* receive(warehouse, flour, "6", "4", { lot: { code: "F-2" } }));
        yield* receive(warehouse, crumbs, "5");
        const { id, lineOf, byProductOf } = yield* released({
          variantId: bread,
          warehouseId: warehouse.id,
          amount: "4",
        });
        // Six of the old and two of the new are set aside.
        yield* orders.consume(id, {
          lines: [
            {
              lineId: lineOf(flour),
              quantity: quantity("3"),
              lotId: fresh,
              locationId: warehouse.defaults.stock,
            },
            { lineId: lineOf(flour), quantity: quantity("1"), lotId: old },
          ],
        });
        const lots = yield* Lots.Lots;
        const leftOf = Effect.fnUntraced(function* (lotId: Lot.LotId) {
          const { items } = yield* Stock.Stock.use((stock) => stock.levels({ lotIds: [lotId] }));

          return Array.map(
            items,
            ({ onHand, reserved }) =>
              `${amountOf({ amount: onHand })} (${amountOf({ amount: reserved })})`,
          );
        });
        expect([yield* leftOf(old), yield* leftOf(fresh), yield* promisesOf(flour)]).toEqual([
          ["5 (4)"],
          ["3 (0)"],
          [`${id} 4+0 partially-fulfilled`],
        ]);

        yield* orders.produce(id, {
          lines: [
            { quantity: quantity("3"), lot: { code: "B-1" } },
            { quantity: quantity("1"), lot: { code: "B-2" }, unitCost: money("30") },
          ],
          byProducts: [{ lineId: byProductOf(crumbs), quantity: quantity("4") }],
          takesComponents: true,
        });
        const traced = yield* lots.trace(fresh, "forward");
        expect(
          Array.sort(
            Array.map(traced.lots, ({ code }) => code),
            O.String,
          ),
        ).toEqual(["B-1", "B-2", "F-2"]);
        // Three at 27, which is nine tenths of 30, and one at what its line says.
        expect([yield* worthOf({ variantId: bread }), yield* levelsOf(crumbs)]).toEqual([
          "4 worth 111",
          ["5 (0)"],
        ]);
      }).pipe(inCompany),
    );

    it.effect("is the only work order whose promises a posting for it settles", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { warehouse, table, leg, top } = yield* newTable();
        yield* receive(warehouse, leg, "50");
        yield* receive(warehouse, top, "10");
        const mine = yield* released({ variantId: table, warehouseId: warehouse.id, amount: "1" });
        const theirs = yield* released({
          variantId: table,
          warehouseId: warehouse.id,
          amount: "1",
        });
        const sold = yield* need(warehouse, leg, "SO-1", "1");
        const reservations = yield* Reservations.Reservations;
        const promiseTo = Effect.fnUntraced(function* (documentId: string) {
          const { items } = yield* reservations.find({
            eq: { documentId, variantId: leg.variantId },
          });

          return first(items).id;
        });
        const takes = Effect.fnUntraced(function* (
          documentId: string,
          line: Partial<StockMove.Line>,
        ) {
          return yield* refusalOf(
            post(
              "production-consume",
              [
                {
                  variantId: leg.variantId,
                  quantity: quantity("1"),
                  from: inside(warehouse),
                  to: outside("production"),
                  ...line,
                },
              ],
              { source: { kind: "WorkOrder", id: documentId } },
            ),
          );
        });
        const arrivals = yield* Arrivals.Arrivals;
        const { items } = yield* arrivals.find({ eq: { documentId: theirs.id, variantId: table } });
        const arriving = { from: outside("production"), to: inside(warehouse) };
        expect([
          yield* takes(mine.id, { reservationId: yield* promiseTo(theirs.id) }),
          yield* takes("SO-1", { reservationId: sold.id }),
          yield* takes(mine.id, {
            reservationId: yield* promiseTo(mine.id),
            variantId: top.variantId,
          }),
          yield* takes(mine.id, { reservationId: yield* promiseTo(mine.id), ...arriving }),
          yield* takes(mine.id, { ...arriving, variantId: table, incomingId: first(items).id }),
          yield* takes(theirs.id, { ...arriving, incomingId: first(items).id }),
        ]).toEqual([
          "inventory.unknown-reservation",
          "inventory.unknown-reservation",
          "inventory.unknown-reservation",
          "inventory.unknown-reservation",
          "inventory.unknown-incoming",
          "inventory.unknown-incoming",
        ]);
      }).pipe(inCompany),
    );

    it.effect("goes to the line of a sales order that it was made for before others", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table: variantId } = yield* newTable();
        // The first two have waited for longer, and the other line is of the same order.
        yield* need(warehouse, { variantId }, "SO-1", "3");
        yield* need(warehouse, { variantId }, "SO-2", "1");
        const line = { variantId, quantity: quantity("2"), warehouseId: warehouse.id };
        yield* need(
          warehouse,
          { variantId },
          "SO-3",
          "2",
          {},
          {
            lines: [
              { ...line, lineId: "1" },
              { ...line, lineId: "2" },
            ],
          },
        );
        const { id } = yield* orders.create({
          variantId,
          warehouseId: warehouse.id,
          quantity: quantity("5"),
          startsOn: day("1970-01-05"),
          origin: { kind: "sales-order", id: "SO-3", lineId: "2" },
        });
        yield* orders.release(id);
        yield* orders.produce(id, { lines: [{ quantity: quantity("1") }] });
        expect(yield* promisesOf({ variantId })).toEqual([
          "SO-1 0+3",
          "SO-2 0+1",
          "SO-3 0+2",
          "SO-3 1+1",
        ]);
        // What the line does not need is shared out as ever.
        yield* orders.produce(id, { lines: [{ quantity: quantity("4") }] });
        expect(yield* promisesOf({ variantId })).toEqual([
          "SO-1 3+0",
          "SO-2 0+1",
          "SO-3 0+2",
          "SO-3 2+0",
        ]);
      }).pipe(inCompany),
    );
  });
};
