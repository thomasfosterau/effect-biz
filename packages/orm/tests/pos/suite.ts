import { layer } from "@effect/vitest";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as PriceList from "@thomasfosterau/effect-biz/catalogue/PriceList";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import type * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
import * as Shift from "@thomasfosterau/effect-biz/pos/Shift";
import * as ShiftEvent from "@thomasfosterau/effect-biz/pos/ShiftEvent";
import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
import * as Stores from "@thomasfosterau/effect-biz/pos/Stores";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as LookUp from "../../src/LookUp.ts";
import * as Pos from "../../src/pos/Pos.ts";
import type { On } from "../databases.ts";
import {
  AUD,
  decimal,
  inCompany,
  money,
  newWarehouse,
  refusalOf,
  servicesOver,
  show,
  takeEvents,
} from "../inventory/fixtures.ts";
import { storesIn } from "../inventory/sql.ts";

const USD = Currency.make("USD");

/** The services of point of sale on one database, with what they read beneath them. */
export const servicesOn = <E>(database: On<E>["database"]) =>
  Pos.layer.pipe(
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [Pos.module]),
        undefined,
        [
          Stores.actions,
          Registers.actions,
          Shifts.actions,
          StoredValues.actions,
          StoredValueExpiry.actions,
        ],
        LookUp.policies([Pos.lookUp]),
      ),
    ),
  );

const newList = (currency = AUD, isTaxInclusive = true) =>
  PriceLists.PriceLists.use((lists) =>
    lists.create({ name: `Retail ${currency}`, currency, isTaxInclusive }),
  );

const newStore = (
  { id: warehouseId }: Pick<Warehouse.Warehouse, "id">,
  { id: priceListId }: Pick<PriceList.PriceList, "id">,
  code = "SYD",
) =>
  Stores.Stores.use((stores) =>
    stores.create({ code, name: `Shop ${code}`, warehouseId, priceListId }),
  );

/** A store with one register. */
const newTill = Effect.fnUntraced(function* () {
  const store = yield* newStore(yield* newWarehouse("SYD"), yield* newList());
  const registers = yield* Registers.Registers;

  return {
    store,
    register: yield* registers.create({ storeId: store.id, code: "FRONT", name: "Front" }),
  };
});

const refusalsOf = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(calls, (call) => refusalOf(call), { concurrency: 1 });

const counted = (pieces: Record.ReadonlyRecord<string, number>) =>
  Array.map(Record.toEntries(pieces), ([denomination, each]) => ({
    denomination: decimal(denomination),
    pieces: each,
  }));

/** Every rule of stores, registers and shifts, on one database. */
export const posSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`point of sale, ${name}`, (it) => {
    it.effect("sells from where a warehouse keeps stock, in the currency of a price list", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const stores = yield* Stores.Stores;
        const sydney = yield* newWarehouse("SYD");
        const perth = yield* newWarehouse("PER");
        const retail = yield* newList();
        const store = yield* newStore(sydney, retail);
        expect(store).toMatchObject({
          locationId: sydney.defaults.stock,
          currency: "AUD",
          isTaxInclusive: true,
        });

        const sale = yield* newList(AUD, false);
        const moved = yield* stores.update(store.id, {
          warehouseId: perth.id,
          priceListId: sale.id,
        });
        expect(moved).toMatchObject({ locationId: perth.defaults.stock, isTaxInclusive: false });
        expect(yield* stores.get(store.id)).toEqual(moved);
        const american = yield* newList(USD);
        expect(
          yield* refusalsOf([
            stores.update(store.id, { priceListId: american.id }),
            stores.update(store.id, { locationId: sydney.defaults.stock }),
            stores.update(store.id, { locationId: perth.defaults.quality }),
            newStore(sydney, retail),
          ]),
        ).toEqual([
          "pos.price-list-currency",
          "ValidationError",
          "ValidationError",
          "AlreadyExists",
        ]);

        const other = yield* newStore(sydney, retail, "MEL");
        expect(yield* refusalOf(stores.update(other.id, { code: "SYD" }))).toBe("AlreadyExists");
        yield* Warehouses.Warehouses.use((warehouses) => warehouses.archive(perth.id));
        expect(yield* refusalOf(newStore(perth, retail, "PER"))).toBe("ValidationError");
        yield* PriceLists.PriceLists.use((lists) => lists.archive(sale.id));
        expect(yield* refusalOf(newStore(sydney, sale, "PER"))).toBe("ValidationError");
      }).pipe(inCompany),
    );

    it.effect("sells from a shop floor within a warehouse", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const sydney = yield* newWarehouse("SYD");
        const locations = yield* Locations.Locations;
        const floor = yield* locations.create({
          warehouseId: sydney.id,
          code: "FLOOR",
          name: "Shop floor",
        });
        const stores = yield* Stores.Stores;
        const store = yield* stores.create({
          code: "SYD",
          name: "Sydney",
          warehouseId: sydney.id,
          locationId: floor.id,
          priceListId: (yield* newList()).id,
        });
        expect(store.locationId).toBe(floor.id);
      }).pipe(inCompany),
    );

    it.effect("archives a store after its registers, and a register after its shift", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const stores = yield* Stores.Stores;
        const registers = yield* Registers.Registers;
        const shifts = yield* Shifts.Shifts;
        const { store, register } = yield* newTill();
        const shift = yield* shifts.open({ registerId: register.id, float: money("0") });
        const create = registers.create({ storeId: store.id, code: "BACK", name: "Back" });
        expect(yield* refusalOf(registers.archive(register.id))).toBe("pos.shift-open");
        yield* shifts.close(shift.id, { count: [] });
        expect(yield* refusalOf(stores.archive(store.id))).toBe("pos.store-in-use");
        yield* registers.archive(register.id);
        yield* stores.archive(store.id);
        expect(
          yield* refusalsOf([
            create,
            registers.restore(register.id),
            shifts.open({ registerId: register.id, float: money("0") }),
          ]),
        ).toEqual(["InvalidTransition", "InvalidTransition", "InvalidTransition"]);

        yield* stores.restore(store.id);
        yield* registers.restore(register.id);
        const again = registers.create({ storeId: store.id, code: "FRONT", name: "Front" });
        expect(yield* refusalOf(again)).toBe("AlreadyExists");
      }).pipe(inCompany),
    );

    it.effect("adds up to the count, whatever moved", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const shifts = yield* Shifts.Shifts;
        const { register } = yield* newTill();
        const { id } = yield* shifts.open({ registerId: register.id, float: money("200.10") });
        yield* shifts.moveCash(id, { kind: "paid-in", amount: money("50.20"), reason: "Change" });
        yield* shifts.moveCash(id, { kind: "paid-out", amount: money("4.50"), reason: "Milk" });
        yield* shifts.openDrawer(id);
        const open = yield* shifts.moveCash(id, {
          kind: "dropped",
          amount: money("100"),
          reason: "To the safe",
        });
        expect(show(Shift.expectedCash(open))).toBe("145.8 AUD");

        const count = counted({ "100": 1, "20": 2, "5": 1, "0.10": 7 });
        expect(yield* refusalOf(shifts.close(id, { count }))).toBe("pos.unexplained-variance");
        const closed = yield* shifts.close(id, { count, reason: "A coin is missing" });
        const closing = yield* Effect.fromOption(closed.closing);
        expect([closing.counted, closing.expected, closing.variance].map(show)).toEqual([
          "145.7 AUD",
          "145.8 AUD",
          "-0.1 AUD",
        ]);
        expect(Equal.equals(yield* shifts.get(id), closed)).toBe(true);
        expect(
          yield* refusalsOf([
            shifts.close(id, { count, reason: "Again" }),
            shifts.openDrawer(id),
            shifts.moveCash(id, { kind: "paid-in", amount: money("1"), reason: "Late" }),
          ]),
        ).toEqual(["InvalidTransition", "InvalidTransition", "InvalidTransition"]);

        const { items } = yield* shifts.movements(id);
        expect(
          Array.map(items, ({ kind, amount }) => [
            kind,
            Option.getOrNull(Option.map(amount, show)),
          ]),
        ).toEqual([
          ["paid-in", "50.2 AUD"],
          ["paid-out", "4.5 AUD"],
          ["no-sale", null],
          ["dropped", "100 AUD"],
        ]);
        expect(
          Array.map(
            yield* takeEvents({
              Opened: ShiftEvent.Opened,
              CashMoved: ShiftEvent.CashMoved,
              DrawerOpened: ShiftEvent.DrawerOpened,
              Closed: ShiftEvent.Closed,
            }),
            ({ type }) => type,
          ),
        ).toEqual([
          "pos.shift.opened",
          "pos.shift.cash-moved",
          "pos.shift.cash-moved",
          "pos.shift.drawer-opened",
          "pos.shift.cash-moved",
          "pos.shift.closed",
        ]);
      }).pipe(inCompany),
    );

    it.effect("refuses money that the drawer can't hold", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const shifts = yield* Shifts.Shifts;
        const { register } = yield* newTill();
        const float = (amount: string, currency = AUD) =>
          refusalOf(shifts.open({ registerId: register.id, float: money(amount, currency) }));
        expect([yield* float("1", USD), yield* float("-1")]).toEqual([
          "core.currency-mismatch",
          "ValidationError",
        ]);
        expect(yield* float("0.001")).not.toBe("Accepted");
        expect(yield* float("1")).toBe("Accepted");
      }).pipe(inCompany),
    );

    it.effect("lets one of two people who open a shift on one register at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const shifts = yield* Shifts.Shifts;
        const { register } = yield* newTill();
        const open = shifts.open({ registerId: register.id, float: money("100") });
        const outcomes = yield* Effect.all([refusalOf(open), refusalOf(open)], {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(Array.sort(outcomes, Order.String)).toEqual(["Accepted", "pos.shift-open"]);

        const first = yield* Effect.fromOption(
          Array.head((yield* shifts.find({ eq: { registerId: register.id } })).items),
        );
        yield* shifts.close(first.id, { count: counted({ "100": 1 }) }, first.audit.version);
        const second = yield* open;
        expect([first.number, second.number]).toEqual([1, 2]);
        const late = shifts.openDrawer(second.id, "Change", second.audit.version + 1);
        expect(yield* refusalOf(late)).toBe("ConcurrencyConflict");
      }).pipe(inCompany),
    );

    it.effect("keeps every movement of two that are recorded at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const shifts = yield* Shifts.Shifts;
        const { register } = yield* newTill();
        const { id } = yield* shifts.open({ registerId: register.id, float: money("0") });
        yield* Effect.forEach(
          ["1.10", "2.20"],
          (amount) =>
            shifts.moveCash(id, { kind: "paid-in", amount: money(amount), reason: "Change" }),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(show(Shift.expectedCash(yield* shifts.get(id)))).toBe("3.3 AUD");
        expect((yield* shifts.movements(id)).items).toHaveLength(2);
      }).pipe(inCompany),
    );
  });
