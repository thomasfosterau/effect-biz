import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as InventoryLedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as LedgerLink from "@thomasfosterau/effect-biz/manufacturing/LedgerLink";
import type * as WorkOrder from "@thomasfosterau/effect-biz/manufacturing/WorkOrder";
import type * as WorkOrderCost from "@thomasfosterau/effect-biz/manufacturing/WorkOrderCost";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as WorkOrders from "@thomasfosterau/effect-biz/manufacturing/WorkOrders";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Struct from "effect/Struct";
import { expect } from "vite-plus/test";
import * as SqlAccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";
import type { On } from "../databases.ts";
import {
  amountOf,
  day,
  decimal,
  handleAll,
  money,
  newProduct,
  quantity,
  receive,
  refusalOf,
  some,
  worthOf,
} from "../inventory/fixtures.ts";
import { newMade } from "./fixtures.ts";
import { billFor, inCompany, lee, newTable, runner, servicesOn } from "./orderFixtures.ts";

const needs = [...InventoryLedgerLink.needs, ...LedgerLink.needs];

/** All that each subscriber may do, as the guides say. */
const grants = Array.flatMap(
  [
    [InventoryLedgerLink.NAME, [Stock.actions.action("read")]],
    [LedgerLink.NAME, [WorkOrders.actions.action("cost")]],
  ] as const,
  ([name, own]) =>
    Array.map(
      [...own, AccountMappings.actions.action("read"), Journals.actions.action("record")],
      (id) =>
        Auth.Policy.permit({
          id: `${name}-${id}`,
          principal: Auth.Policy.eq(Auth.System.ref(name)),
          action: Auth.Policy.eq(Auth.Entity.ref("Action", id)),
        }),
    ),
);

/** Work orders and inventory beside a ledger, on one database. */
const booksOn = <E>(database: On<E>["database"]) =>
  SqlAccountMappings.layer.pipe(
    Layer.provideMerge(Ledger.layer),
    Layer.provide(PostingNeeds.layer(needs)),
    Layer.provide(
      Layer.unwrap(
        Effect.map(
          Effect.all([InventoryLedgerLink.poster, LedgerLink.poster], { concurrency: 1 }),
          WaitingPostings.layer,
        ),
      ),
    ),
    Layer.provideMerge(
      servicesOn(database, [...runner, lee, ...grants], {
        modules: [Ledger.module, SqlAccountMappings.module],
        catalogues: [
          Accounts.actions,
          AccountMappings.actions,
          Journals.actions,
          Balances.actions,
          Periods.actions,
        ],
      }),
    ),
  );

/** An account for each purpose, named for it. */
const mapAccounts = Effect.fnUntraced(function* () {
  const accounts = yield* Accounts.Accounts;
  const rules = yield* Effect.forEach(
    needs,
    ({ purpose, kinds }) =>
      Effect.map(
        accounts.create({
          code: purpose,
          name: purpose,
          kind: Array.headNonEmpty(kinds),
          isControl: true,
        }),
        ({ id: accountId }) => ({ purpose, accountId }),
      ),
    { concurrency: 1 },
  );
  yield* AccountMappings.AccountMappings.use((mappings) => mappings.set({ rules }));
});

/** Posts what waits, and says what each account comes to, but for those at zero. */
const balances = Effect.fnUntraced(function* () {
  yield* handleAll(yield* InventoryLedgerLink.postValuations);
  yield* handleAll(yield* LedgerLink.postCosts);
  const { rows } = yield* Balances.Balances.use((service) =>
    service.trialBalance({ asAt: day("1970-12-31") }),
  );

  return Record.fromEntries(
    Array.map(rows, ({ code, debit, credit }) => [
      code,
      amountOf({ amount: BigDecimal.subtract(debit.amount, credit.amount) }),
    ]),
  );
});

/** What a report says, in short. */
const costsIn = ({ elements, planned, spent, made, difference }: WorkOrderCost.Report) => ({
  ...Record.fromEntries(
    Array.map(elements, (each) => [
      each.element,
      `${amountOf(each.spent)} of ${Option.match(each.planned, { onNone: () => "?", onSome: amountOf })}`,
    ]),
  ),
  planned: Option.map(planned, amountOf),
  spent: amountOf(spent),
  made: amountOf(made),
  difference: amountOf(difference),
});

/** Plans and releases an order. */
const released = Effect.fnUntraced(function* (
  input: Pick<WorkOrder.CreateInput, "variantId" | "warehouseId">,
  amount: string,
) {
  const orders = yield* WorkOrders.WorkOrders;
  const { id } = yield* orders.create({
    ...input,
    quantity: quantity(amount),
    startsOn: day("1970-01-05"),
  });
  return yield* orders.release(id);
});

/** Every rule of what stored orders cost, on one database. */
export const workOrderCostSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(booksOn(database), { buildPerTest: true })(`what orders cost, ${name}`, (it) => {
    it.effect("adds up to what stock is worth, and leaves nothing in progress once closed", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* mapAccounts();
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse, table, top, leg, screw } = yield* newTable({
          saw: { labour: money("60"), machine: money("30") },
          bench: { labour: money("45"), overhead: money("15") },
        });
        yield* receive(warehouse, leg, "50", "11");
        yield* receive(warehouse, top, "10", "9");
        yield* receive(warehouse, screw, "30", "1");
        const { id } = yield* released({ variantId: table, warehouseId: warehouse.id }, "10");
        expect(costsIn(yield* orders.cost(id))).toEqual({
          material: "0 of 820",
          labour: "0 of 840",
          machine: "0 of 240",
          overhead: "0 of 120",
          planned: Option.some("2020"),
          spent: "0",
          made: "0",
          difference: "0",
        });

        yield* orders.report(id, { operation: "CUT", minutes: decimal("540") });
        // What an hour costs from now on changes nothing of what was reported.
        const { items: centres } = yield* WorkCentres.WorkCentres.use((service) =>
          service.find({ eq: { code: "SAW" } }),
        );
        yield* WorkCentres.WorkCentres.use((service) =>
          service.update(some(Array.head(centres)).id, { rates: { labour: money("600") } }),
        );
        yield* orders.report(id, { operation: "CUT", minutes: decimal("-60") });
        yield* orders.report(id, { operation: "ASSEMBLE", minutes: decimal("600") });
        yield* orders.produce(id, {
          lines: [{ quantity: quantity("9") }],
          scrapped: quantity("1"),
          takesComponents: true,
        });
        // 40 legs at 11, 10 tops at 9 and 22 screws at 1 left stock; the varnish is 10 at 10.
        const open = {
          material: "652 of 820",
          labour: "930 of 840",
          machine: "240 of 240",
          overhead: "150 of 120",
          planned: Option.some("2020"),
          spent: "1972",
          made: "1818",
          difference: "154",
        };
        expect(costsIn(yield* orders.cost(id))).toEqual(open);
        const before = yield* balances();
        expect(before).toMatchObject({
          "inventory.work-in-progress": "154",
          "manufacturing.labour": "-930",
          "manufacturing.machine": "-240",
          "manufacturing.overhead": "-150",
          "manufacturing.consumables": "-100",
        });

        expect(yield* refusalOf(orders.close(id))).toBe("InvalidTransition");
        yield* orders.complete(id);
        const closed = yield* orders.close(id);
        expect([closed.status, Option.isSome(closed.closed)]).toEqual(["closed", true]);
        // What stock is worth stays as it is, and the report says what it did.
        expect([
          yield* worthOf({ variantId: table }),
          costsIn(yield* orders.cost(id)),
          yield* balances(),
        ]).toEqual([
          "9 worth 1818",
          open,
          {
            ...Struct.omit(before, ["inventory.work-in-progress"]),
            "manufacturing.variance": "154",
          },
        ]);
        const { difference } = yield* InventoryLedgerLink.reconcile();
        expect(amountOf(difference)).toBe("0");
        expect([
          yield* refusalOf(orders.report(id, { operation: "CUT", minutes: decimal("1") })),
          yield* refusalOf(orders.consume(id)),
          yield* refusalOf(orders.close(id)),
        ]).toEqual(["InvalidTransition", "InvalidTransition", "InvalidTransition"]);
      }).pipe(inCompany),
    );

    it.effect("takes an expense off when an order cost less than it was to", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* mapAccounts();
        const orders = yield* WorkOrders.WorkOrders;
        const { warehouse } = yield* newTable();
        const stool = yield* newMade("Stool");
        const seat = yield* newProduct("Seat");
        yield* billFor(stool, [{ variantId: seat.variantId, quantity: quantity("1") }]);
        yield* receive(warehouse, seat, "3", "7");
        const { id } = yield* released({ variantId: stool, warehouseId: warehouse.id }, "3");
        yield* orders.produce(id, { lines: [{ quantity: quantity("3") }], takesComponents: true });
        yield* orders.complete(id);
        yield* orders.close(id);
        expect(yield* balances()).toEqual({
          "inventory.stock": "30",
          "inventory.goods-received": "-21",
          "manufacturing.variance": "-9",
        });
      }).pipe(inCompany),
    );
  });
};
