import { expect } from "vite-plus/test";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as AllocationStrategy from "@thomasfosterau/effect-biz/inventory/AllocationStrategy";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as ReservationEvent from "@thomasfosterau/effect-biz/inventory/ReservationEvent";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import {
  amountOf,
  day,
  inside,
  issue,
  levelsOf,
  need,
  newProduct,
  newShelf,
  newWarehouse,
  promisesOf,
  receive,
  refusalOf,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const release = Effect.fnUntraced(function* (documentId: string) {
  const reservations = yield* Reservations.Reservations;
  return yield* reservations.release({
    companyId: yield* Tenancy.currentCompany,
    demand: "sales-order",
    documentId,
  });
});

export const reservationsSuite = <E>(storage: Storage<E>): void =>
  suite("Reservations", storage, (test) => {
    test("what there is is set aside, the rest waits, and arrivals go to the soonest wanted", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "3");
        yield* need(sydney, mug, "A", "2");
        yield* need(sydney, mug, "B", "4", { requestedOn: day("1970-02-10") });
        yield* need(sydney, mug, "C", "4", { requestedOn: day("1970-02-01") });
        expect(yield* promisesOf(mug)).toEqual(["A 2+0", "B 1+3", "C 0+4"]);
        yield* receive(sydney, mug, "5");
        expect(yield* promisesOf(mug)).toEqual(["A 2+0", "B 2+2", "C 4+0"]);
        yield* release("C");
        expect(yield* promisesOf(mug)).toEqual(["A 2+0", "B 4+0", "C 0+4 released"]);
        expect(yield* levelsOf(mug)).toEqual(["8 (6)"]);
      }));

    test("asking again changes nothing, and asking for less gives up the rest", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        yield* receive(sydney, mug, "5");
        yield* need(sydney, mug, "A", "4");
        yield* need(sydney, mug, "B", "3");
        yield* takeEvents(ReservationEvent);
        yield* need(sydney, mug, "A", "4");
        expect(yield* takeEvents(ReservationEvent)).toHaveLength(0);
        yield* need(sydney, mug, "A", "1");
        expect(yield* promisesOf(mug)).toEqual(["A 1+0", "B 3+0"]);
        expect(
          Array.map(yield* takeEvents(ReservationEvent), ({ payload }) => payload),
        ).toHaveLength(2);
      }));

    test("a document that goes to another warehouse gives up what it had in the first", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const perth = yield* newWarehouse("PER");
        yield* receive(sydney, mug, "2");
        yield* receive(perth, mug, "1");
        yield* need(sydney, mug, "A", "2");
        yield* need(sydney, mug, "B", "2");
        yield* need(perth, mug, "A", "2");
        expect(yield* promisesOf(mug)).toEqual(["A 1+1", "B 2+0"]);
      }));

    test("they are found by the day that they are wanted, or else were made", () =>
      Effect.gen(function* () {
        const reservations = yield* Reservations.Reservations;
        const { sydney, mug } = yield* newShelf();
        yield* need(sydney, mug, "A", "1", { requestedOn: day("1970-02-10") });
        yield* need(sydney, mug, "B", "1", { requestedOn: day("1969-12-31") });
        // It is the first of January.
        yield* need(sydney, mug, "C", "1");
        const since = (on: string) =>
          Effect.map(
            reservations.find({ eq: { variantId: mug.variantId }, wantedSince: day(on) }),
            ({ items }) => Array.map(items, ({ documentId }) => documentId).toSorted(),
          );
        expect([
          yield* since("1969-12-31"),
          yield* since("1970-01-01"),
          yield* since("1970-01-02"),
          yield* since("1970-02-11"),
        ]).toEqual([["A", "B", "C"], ["A", "C"], ["A"], []]);
      }));

    test("priority comes first when the host's strategy says so", () =>
      Effect.gen(function* () {
        const { sydney, mug } = yield* newShelf();
        const soon = yield* need(sydney, mug, "A", "2", { requestedOn: day("1970-02-01") });
        const important = yield* need(sydney, mug, "B", "2", {}, { priority: 5 });
        const both = [important, soon];
        const order = (by: typeof AllocationStrategy.byPriority) =>
          Array.map(Array.sort(both, by), ({ documentId }) => documentId);
        expect(order(AllocationStrategy.byRequestedDate)).toEqual(["A", "B"]);
        expect(order(AllocationStrategy.byPriority)).toEqual(["B", "A"]);
      }));

    test("the lot that expires first goes first, and an expired one not at all", () =>
      Effect.gen(function* () {
        const { sydney } = yield* newShelf();
        const milk = yield* newProduct("Milk", { tracking: { mode: "lot", hasExpiry: true } });
        const lot = (code: string, expiresOn: string) => ({
          lot: { code, expiresOn: day(expiresOn) },
        });
        yield* receive(sydney, milk, "2", "1", lot("OLD", "1969-12-01"));
        yield* receive(sydney, milk, "2", "1", lot("LATE", "1970-03-01"));
        yield* receive(sydney, milk, "2", "1", lot("SOON", "1970-02-01"));
        const { allocations } = yield* need(sydney, milk, "A", "3");
        expect(Array.map(allocations, ({ quantity: amount }) => amountOf({ amount }))).toEqual([
          "2",
          "1",
        ]);
        yield* need(sydney, milk, "B", "3");
        expect(yield* promisesOf(milk)).toEqual(["A 3+0", "B 1+2"]);
        expect(yield* refusalOf(issue(sydney, milk, "1", { lot: { code: "OLD" } }))).toBe(
          "inventory.lot-expired",
        );
      }));

    test("only pickable locations are shared out, and one that becomes so on request", () =>
      Effect.gen(function* () {
        const locations = yield* Locations.Locations;
        const reservations = yield* Reservations.Reservations;
        const { sydney, mug } = yield* newShelf();
        const back = yield* locations.create({
          warehouseId: sydney.id,
          code: "BACK",
          isPickable: false,
        });
        yield* receive(sydney, mug, "2", "4", { to: inside(sydney, back) });
        yield* need(sydney, mug, "A", "2");
        expect(yield* promisesOf(mug)).toEqual(["A 0+2"]);
        yield* locations.update(back.id, { isPickable: true });
        yield* reservations.allocate({
          companyId: yield* Tenancy.currentCompany,
          warehouseId: sydney.id,
          variantIds: [mug.variantId],
        });
        expect(yield* promisesOf(mug)).toEqual(["A 2+0"]);
      }));
  });
