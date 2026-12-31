/** Unit: the rules that a provider takes from core, which hold whatever keeps the stock. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import * as AllocationStrategy from "../../src/inventory/AllocationStrategy.ts";
import * as Picking from "../../src/inventory/internal/picking.ts";
import * as Location from "../../src/inventory/Location.ts";
import * as Lot from "../../src/inventory/Lot.ts";
import * as ReplenishmentRule from "../../src/inventory/ReplenishmentRule.ts";
import * as Reservation from "../../src/inventory/Reservation.ts";
import * as Shipment from "../../src/inventory/Shipment.ts";
import * as StockLevel from "../../src/inventory/StockLevel.ts";
import * as StockRecord from "../../src/inventory/StockRecord.ts";
import * as Stocktake from "../../src/inventory/Stocktake.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import { day, decimal } from "../catalogue/fixtures.ts";

const idOf = (last: string) => `0190a6e4-1c2d-7abc-8def-${last.padStart(12, "0")}`;
const shelf = (last: string) => Location.LocationId.make(idOf(last));
const lotId = (last: string) => Lot.LotId.make(idOf(last));

describe("nested locations", () => {
  const at = (id: string, parent?: string) => ({
    id: shelf(id),
    parentId: Option.map(Option.fromUndefinedOr(parent), shelf),
  });

  it("ends a path at the root, where one is missing, and where one comes round again", () => {
    const tree = Location.treeOf([
      at("1"),
      at("2", "1"),
      at("3", "2"),
      at("4", "9"),
      at("5", "6"),
      at("6", "5"),
    ]);
    expect(Location.pathOf(tree, shelf("3"))).toEqual([shelf("3"), shelf("2"), shelf("1")]);
    expect(Location.pathOf(tree, shelf("4"))).toEqual([shelf("4")]);
    expect(Location.pathOf(tree, shelf("5"))).toEqual([shelf("5"), shelf("6")]);
    expect(Location.within(tree, shelf("2")).toSorted()).toEqual([shelf("2"), shelf("3")]);
  });
});

describe("who is served first", () => {
  const reservations = Effect.fnUntraced(function* (
    each: ReadonlyArray<readonly [id: string, priority: number, requestedOn?: string]>,
  ) {
    const sample = yield* sampleOf(Reservation.Reservation);

    return Array.map(each, ([id, priority, requestedOn]) => ({
      ...fieldsOf(sample),
      id: Reservation.ReservationId.make(idOf(id)),
      priority,
      requestedOn: Option.map(Option.fromUndefinedOr(requestedOn), day),
    }));
  });
  const candidates = Effect.fnUntraced(function* (
    each: ReadonlyArray<readonly [lot?: string, expiresOn?: string]>,
  ) {
    const level = yield* sampleOf(StockLevel.StockLevel);
    const location = yield* sampleOf(Location.Location);
    const lot = yield* sampleOf(Lot.Lot);

    return Array.map(each, ([id, expiresOn]) => ({
      level,
      location,
      lot: Option.map(Option.fromUndefinedOr(id), (last) => ({
        ...fieldsOf(lot),
        id: lotId(last),
        expiresOn: Option.map(Option.fromUndefinedOr(expiresOn), day),
      })),
    }));
  });
  const lotsOf = (sorted: ReadonlyArray<AllocationStrategy.Candidate>) =>
    Array.map(sorted, ({ lot }) =>
      Option.getOrUndefined(Option.map(lot, ({ id }) => id.slice(-1))),
    );

  it.effect("those wanted soonest, and those of no day last", () =>
    Effect.gen(function* () {
      const waiting = yield* reservations([
        ["1", 0],
        ["2", 9, "2026-02-01"],
        ["3", 0, "2026-01-01"],
      ]);
      const by = (order: typeof AllocationStrategy.byPriority) =>
        Array.map(Array.sort(waiting, order), ({ id }) => id.slice(-1)).join("");
      expect(by(AllocationStrategy.byRequestedDate)).toBe("321");
      expect(by(AllocationStrategy.byPriority)).toBe("231");
    }),
  );

  it.effect("with what expires first, or came first", () =>
    Effect.gen(function* () {
      const stock = yield* candidates([[], ["1"], ["2", "2026-02-01"], ["3", "2026-01-01"]]);
      expect(lotsOf(Array.sort(stock, AllocationStrategy.firstExpired)).slice(0, 2)).toEqual([
        "3",
        "2",
      ]);
      expect(lotsOf(Array.sort(stock, AllocationStrategy.firstIn))).toEqual([
        undefined,
        "1",
        "2",
        "3",
      ]);
    }),
  );
});

describe("what to pick", () => {
  const allocation = (location: string, quantity: string) => ({
    locationId: shelf(location),
    lotId: Option.none(),
    quantity: decimal(quantity),
  });
  const reserving = (allocations: ReadonlyArray<Reservation.Allocation>) =>
    Effect.map(
      sampleOf(Reservation.Reservation),
      (sample) => new Reservation.Reservation({ ...fieldsOf(sample), allocations }),
    );
  const shipping = Effect.fnUntraced(function* (
    { id: reservationId }: Pick<Reservation.Reservation, "id">,
    quantity: string,
    picks: ReadonlyArray<Reservation.Allocation> = [],
    status: Shipment.Shipment["status"] = "picking",
  ) {
    const sample = yield* sampleOf(Shipment.Shipment);
    const line = yield* sampleOf(Shipment.ShipmentLine);

    return new Shipment.Shipment({
      ...fieldsOf(sample),
      status,
      lines: [
        {
          ...line,
          id: StockRecord.LineId.make(idOf(quantity)),
          reservationId,
          quantity: decimal(quantity),
          picks,
        },
      ],
    });
  });
  const textOf = (picks: ReadonlyArray<Reservation.Allocation>) =>
    Array.map(
      picks,
      ({ locationId, quantity }) => `${BigDecimal.format(quantity)} at ${locationId.slice(-1)}`,
    );

  it.effect("the first shipment first, from what nobody has picked yet", () =>
    Effect.gen(function* () {
      const reservation = yield* reserving([allocation("1", "5"), allocation("2", "4")]);
      const first = yield* shipping(reservation, "6", [allocation("1", "2")]);
      const second = yield* shipping(reservation, "4");
      const suggestions = Picking.suggestionsFor([reservation], [first, second]);
      const [one, two] = Picking.picksOf([first, second], suggestions);
      expect(textOf(one?.picks ?? [])).toEqual(["4 at 2"]);
      expect(textOf(two?.picks ?? [])).toEqual(["3 at 1"]);
      expect(two?.short).toEqual(decimal("1"));
      expect(HashMap.size(suggestions)).toBe(2);
    }),
  );

  it.effect("nothing more for what is packed, and what no shipment has is unclaimed", () =>
    Effect.gen(function* () {
      const reservation = yield* reserving([allocation("1", "5")]);
      const packed = yield* shipping(reservation, "3", [allocation("1", "3")], "packed");
      const [pick] = Picking.picksOf([packed], Picking.suggestionsFor([reservation], [packed]));
      expect(pick?.picks).toEqual([]);
      expect(Picking.unclaimedOf(reservation, [packed])).toEqual(decimal("2"));
      expect(Picking.unclaimedOf(reservation, [packed, packed])).toEqual(decimal("0"));
    }),
  );

  it.effect(
    "a pick takes the place of what was picked there before, and none of it takes it away",
    () =>
      Effect.gen(function* () {
        const { lines } = yield* shipping(yield* reserving([]), "6", [
          allocation("1", "2"),
          allocation("2", "1"),
        ]);
        const line = yield* Effect.fromOption(Array.head(lines));
        const { picks } = Picking.withPick(line, allocation("1", "4"));
        expect(textOf(picks)).toEqual(["1 at 2", "4 at 1"]);
        expect(textOf(Picking.withPick(line, allocation("2", "0")).picks)).toEqual(["2 at 1"]);
      }),
  );
});

describe("replenishment", () => {
  const policyOf = Schema.decodeSync(ReplenishmentRule.Policy);
  const rule = {
    policy: policyOf({ _tag: "ReorderPoint", point: "10", quantity: "24" }),
    safetyStock: decimal("0"),
    seasons: [
      { from: "12-01", to: "01-31", policy: policyOf({ _tag: "MinMax", min: "50", max: "80" }) },
    ],
  };

  it.each([
    ["2026-06-01", "11", undefined],
    ["2026-06-01", "10", "24"],
    // Whole lots of 24, until there is more than the point.
    ["2026-06-01", "-15", "48"],
    // A season may go over the new year.
    ["2026-12-01", "49", "31"],
    ["2026-01-31", "49", "31"],
    ["2026-02-01", "49", undefined],
  ] as const)("on %s, with %s projected", (on, projected, expected) => {
    const short = ReplenishmentRule.shortageOf(rule, decimal(projected), day(on));
    expect(Option.getOrUndefined(Option.map(short, BigDecimal.format))).toBe(expected);
  });
});

describe("a blind stocktake", () => {
  it.effect("says what is expected once it is counted, and not before", () =>
    Effect.gen(function* () {
      const sample = yield* sampleOf(Stocktake.Stocktake);
      const line = yield* sampleOf(Stocktake.CountLine);
      const lines = [{ ...line, expected: Option.some(decimal("5")) }];
      const seen = (status: Stocktake.Stocktake["status"], isBlind: boolean) =>
        Array.map(
          Stocktake.asCounted(
            new Stocktake.Stocktake({ ...fieldsOf(sample), lines, status, isBlind }),
          ).lines,
          ({ expected }) => Option.isSome(expected),
        );
      expect(seen("counting", true)).toEqual([false]);
      expect(seen("counting", false)).toEqual([true]);
      expect(seen("posted", true)).toEqual([true]);
    }),
  );
});
