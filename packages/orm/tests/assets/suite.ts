import { layer } from "@effect/vitest";
import * as Address from "@thomasfosterau/effect-biz/Address";
import type * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import * as AssetFiles from "@thomasfosterau/effect-biz/assets/AssetFiles";
import * as AssetRegister from "@thomasfosterau/effect-biz/assets/Assets";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import { day, hire, newDepartment } from "../hr/fixtures.ts";
import { newWarehouse, some } from "../inventory/fixtures.ts";
import { asLee, decimal, money, refusalOf, takeEvents } from "../sales/fixtures.ts";
import { at, inCompany, newAsset, servicesOn, shown } from "./fixtures.ts";

const address = (line: string): Asset.Place => ({
  kind: "address",
  address: new Address.Address({
    country: Country.CountryCode.make("AU"),
    lines: [line],
    locality: Option.none(),
    subdivision: Option.none(),
    postcode: Option.none(),
  }),
});

const [depot, site, yard] = [address("Depot"), address("Site"), address("Yard")];

const numbers = Array.map(({ number }: Asset.Asset) => number);

/** Every rule of the register, on one database. The day is always 1970-01-01. */
export const assetsSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(servicesOn(database), { buildPerTest: true })(`assets, ${name}`, (it) => {
    it.effect("says where an asset was, and who had it, on any past day", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const [ana, ben] = [yield* hire("Ana"), yield* hire("Ben")];
        const { id } = yield* newAsset("Drill", {
          place: depot,
          custodianId: ana.id,
          placedOn: day("1969-11-01"),
        });
        yield* assets.transfer(id, { place: Option.some(site), on: day("1969-12-01") });
        yield* assets.transfer(id, {
          custodianId: Option.some(ben.id),
          on: day("1969-12-10"),
        });
        // Twice in one day: where it ended up counts.
        yield* assets.transfer(id, { place: Option.some(yard), on: day("1969-12-10") });

        const on = (date: string) =>
          Effect.map(
            assets.placementOn(id, day(date)),
            Option.match({
              onNone: () => "unknown",
              onSome: ({ place, custodianId }) =>
                `${at(place)}, ${Option.contains(custodianId, ana.id) ? "Ana" : "Ben"}`,
            }),
          );
        expect(
          yield* Effect.forEach(
            ["1969-10-31", "1969-11-01", "1969-11-30", "1969-12-01", "1969-12-10", "1970-01-01"],
            on,
            { concurrency: 1 },
          ),
        ).toEqual(["unknown", "Depot, Ana", "Depot, Ana", "Site, Ana", "Yard, Ben", "Yard, Ben"]);

        yield* assets.dispose(id, { method: "scrap", on: day("1969-12-20") });
        expect(yield* on("1969-12-20")).toBe("Yard, Ben");
        expect(yield* on("1969-12-21")).toBe("unknown");

        const first = yield* assets.placements(id, { limit: 3 });
        const rest = yield* assets.placements(id, { cursor: some(first.nextCursor) });
        expect(Array.map([...first.items, ...rest.items], shown)).toEqual([
          "1969-11-01 Depot",
          "1969-12-01 Site",
          "1969-12-10 Site",
          "1969-12-10 Yard",
        ]);
      }).pipe(inCompany),
    );

    it.effect("moves what is part of an asset with it, and nothing twice", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const ana = yield* hire("Ana");
        const placedOn = day("1969-11-01");
        const truck = yield* newAsset("Truck", { place: depot, placedOn });
        const crane = yield* newAsset("Crane", { parentId: truck.id, placedOn });
        const hook = yield* newAsset("Hook", {
          parentId: crane.id,
          placedOn,
          custodianId: ana.id,
        });
        const winch = yield* newAsset("Winch", { parentId: truck.id, place: site, placedOn });
        yield* takeEvents(AssetEvent);

        yield* assets.transfer(truck.id, { place: Option.some(site) });
        const moved = yield* assets.get(hook.id);
        expect([at(moved.place), moved.custodianId]).toEqual(["Site", Option.some(ana.id)]);
        // The winch was there already.
        expect((yield* assets.placements(winch.id)).items).toHaveLength(1);
        expect(yield* takeEvents(AssetEvent)).toHaveLength(3);

        yield* assets.transfer(hook.id, { place: Option.some(yard) });
        expect(at((yield* assets.get(crane.id)).place)).toBe("Site");
        // It can't have gone with the truck on a day before it was moved itself.
        const early = { place: Option.some(depot), on: day("1969-12-31") };
        expect(yield* refusalOf(assets.transfer(truck.id, early))).toBe("ValidationError");
        expect(at((yield* assets.get(truck.id)).place)).toBe("Site");
      }).pipe(inCompany),
    );

    it.effect("keeps an asset from being part of itself, or of one that is not there", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const truck = yield* newAsset("Truck");
        const crane = yield* newAsset("Crane", { parentId: truck.id });
        const hook = yield* newAsset("Hook", { parentId: crane.id });
        const into = (id: Asset.AssetId, parentId: Asset.AssetId) =>
          assets.update(id, { parentId: Option.some(parentId) });

        expect(yield* refusalOf(into(truck.id, truck.id))).toBe("assets.parent-cycle");
        expect(yield* refusalOf(into(truck.id, hook.id))).toBe("assets.parent-cycle");

        // Of two that would close a circle at once, one is refused.
        const [left, right] = [yield* newAsset("Left"), yield* newAsset("Right")];
        const both = yield* Effect.all(
          [refusalOf(into(left.id, right.id)), refusalOf(into(right.id, left.id))],
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(both.toSorted()).toEqual(["Accepted", "assets.parent-cycle"]);

        expect(yield* refusalOf(assets.archive(crane.id))).toBe("assets.has-parts");
        yield* assets.archive(hook.id);
        yield* assets.archive(crane.id);
        expect(yield* refusalOf(assets.restore(hook.id))).toBe("ValidationError");
        expect(yield* refusalOf(newAsset("Hook", { parentId: crane.id }))).toBe("ValidationError");
        yield* assets.restore(crane.id);
        yield* assets.restore(hook.id);

        yield* assets.update(hook.id, { parentId: Option.none() });
        yield* into(truck.id, hook.id);
        // Another company of the tenant's has assets of its own.
        expect(yield* refusalOf(inCompany(newAsset("Jib", { parentId: truck.id })))).toBe(
          "ValidationError",
        );
      }).pipe(inCompany),
    );

    it.effect("disposes of an asset with its parts, and changes it no more", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const acquiredOn = day("1969-12-15");
        const placedOn = day("1969-12-01");
        const truck = yield* newAsset("Truck", { acquiredOn, placedOn, cost: money("50000") });
        const crane = yield* newAsset("Crane", { parentId: truck.id, placedOn });
        const radio = yield* newAsset("Radio", { parentId: truck.id, placedOn });
        yield* assets.dispose(radio.id, { method: "write-off", reason: "Stolen" });
        yield* takeEvents(AssetEvent);

        const sell = (on: string, proceeds = money("20000")) =>
          assets.dispose(truck.id, { method: "sale", on: day(on), proceeds });
        expect(yield* refusalOf(sell("1969-12-14"))).toBe("ValidationError");
        expect(yield* refusalOf(sell("1970-01-02"))).toBe("ValidationError");
        const dollars = Money.make(decimal("1"), Currency.make("USD"));
        expect(yield* refusalOf(sell("1969-12-20", dollars))).toBe("ValidationError");
        expect(yield* refusalOf(sell("1969-12-20", money("0.001")))).toBe("ValidationError");
        const sold = yield* sell("1969-12-20");

        expect(sold.status).toBe("disposed");
        const part = some((yield* assets.get(crane.id)).disposal);
        expect([part.on, part.withId, part.proceeds]).toEqual([
          "1969-12-20",
          Option.some(truck.id),
          Option.none(),
        ]);
        expect(some((yield* assets.get(radio.id)).disposal).method).toBe("write-off");
        expect(Array.map(yield* takeEvents(AssetEvent), ({ payload }) => payload)).toMatchObject([
          { assetId: crane.id, withId: truck.id, proceeds: null },
          {
            assetId: truck.id,
            on: "1969-12-20",
            method: "sale",
            category: "equipment",
            cost: { amount: "50000", currency: "AUD" },
            proceeds: { amount: "20000", currency: "AUD" },
          },
        ]);

        expect(
          yield* Effect.forEach(
            [
              assets.transfer(truck.id, { place: Option.some(site) }),
              assets.setStatus(truck.id, "idle"),
              assets.update(truck.id, { description: "Lorry" }),
              assets.archive(truck.id),
              sell("1969-12-21"),
            ],
            refusalOf,
            { concurrency: 1 },
          ),
        ).toEqual(Array.replicate("InvalidTransition", 5));
        expect(yield* refusalOf(newAsset("Jib", { parentId: truck.id }))).toBe("ValidationError");
      }).pipe(inCompany),
    );

    it.effect("takes only places, employees and departments that it can have", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const warehouses = yield* Warehouses.Warehouses;
        const locations = yield* Locations.Locations;
        const [sydney, perth] = [yield* newWarehouse("SYD"), yield* newWarehouse("PER")];
        const bay = yield* locations.create({ warehouseId: sydney.id, code: "BAY" });
        const workshop = yield* newDepartment("SHOP");
        const gone = yield* hire("Gone");
        yield* Employees.Employees.use((employees) =>
          employees.terminate(gone.id, { endsOn: day("1969-12-10") }),
        );
        const { id } = yield* newAsset("Drill", { placedOn: day("1969-12-01") });
        const put = (warehouse: typeof sydney, location?: typeof bay) =>
          assets.transfer(id, {
            place: Option.some({
              kind: "warehouse",
              warehouseId: warehouse.id,
              ...(location !== undefined && { locationId: location.id }),
            }),
          });
        const give = (on: string) =>
          assets.transfer(id, { custodianId: Option.some(gone.id), on: day(on) });

        // Lee may read neither employees nor warehouses, and needn't.
        yield* asLee(put(sydney, bay));
        expect(yield* refusalOf(put(perth, bay))).toBe("ValidationError");
        yield* warehouses.archive(perth.id);
        expect(yield* refusalOf(put(perth))).toBe("ValidationError");

        const byAna = yield* newAsset("Saw", { placedOn: day("1969-12-01") });
        const saw = (on: string) =>
          assets.transfer(byAna.id, { custodianId: Option.some(gone.id), on: day(on) });
        yield* saw("1969-12-10");
        expect(yield* refusalOf(give("1970-01-01"))).toBe("ValidationError");

        const under = { departmentId: Option.some(workshop.id) };
        yield* assets.transfer(id, under);
        const elsewhere = yield* inCompany(newAsset("Van"));
        expect(yield* refusalOf(assets.transfer(elsewhere.id, under))).toBe("ValidationError");
        yield* Departments.Departments.use((departments) => departments.archive(workshop.id));
        expect(yield* refusalOf(assets.transfer(byAna.id, under))).toBe("ValidationError");

        const found = (query: Asset.AssetQuery) =>
          Effect.map(assets.find(query), ({ items }) => numbers(items));
        expect(yield* found({ warehouseIds: [sydney.id] })).toEqual(["A-0001"]);
        expect(yield* found({ locationIds: [bay.id] })).toEqual(["A-0001"]);
        expect(yield* found({ locationIds: [sydney.defaults.stock] })).toEqual([]);
        expect(yield* found({ custodianIds: [gone.id] })).toEqual(["A-0002"]);
        expect(yield* found({ departmentIds: [workshop.id] })).toEqual(["A-0001"]);
      }).pipe(inCompany),
    );

    it.effect("numbers assets, and keeps their own fields", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const old = NumberSequence.DocumentNumber.make("OLD-7");
        const drill = yield* newAsset("Drill", { serialNumber: "AbC-1", status: "idle" });
        yield* newAsset("Saw", { number: old });
        expect(yield* refusalOf(newAsset("Saw", { number: old }))).toBe("AlreadyExists");
        expect(yield* refusalOf(newAsset("Saw", { acquiredOn: day("1970-01-02") }))).toBe(
          "ValidationError",
        );
        expect(numbers((yield* assets.find({ serialNumber: "aBc-1" })).items)).toEqual(["A-0001"]);
        yield* takeEvents(AssetEvent);

        const { version } = drill.audit;
        yield* assets.update(drill.id, {
          description: "Hammer drill",
          cost: Option.some(money("90")),
        });
        expect(yield* refusalOf(assets.update(drill.id, { description: "Late" }, version))).toBe(
          "ConcurrencyConflict",
        );
        yield* assets.setStatus(drill.id, "under-maintenance");
        // What is so already is no event.
        yield* assets.setStatus(drill.id, "under-maintenance");
        yield* assets.transfer(drill.id, { place: Option.none() });
        const events = yield* takeEvents(AssetEvent);
        expect(Array.map(events, ({ type }) => type)).toEqual([
          "assets.asset.updated",
          "assets.asset.status-changed",
        ]);
        expect(events[0]?.payload).toEqual({
          assetId: drill.id,
          changed: ["description", "cost"],
        });
      }).pipe(inCompany),
    );

    it.effect("keeps files with an asset, and gives them only as that asset's", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const files = yield* AssetFiles.AssetFiles;
        const [drill, saw] = [yield* newAsset("Drill"), yield* newAsset("Saw")];
        const upload = (size: number) => ({
          name: "Manual.pdf",
          contentType: "application/pdf",
          content: new Uint8Array(size),
        });
        const manual = yield* files.add(drill.id, upload(4));
        expect(yield* refusalOf(files.add(drill.id, upload(9)))).toBe("ValidationError");
        expect((yield* files.download(drill.id, manual.id)).content).toEqual(new Uint8Array(4));
        expect(yield* refusalOf(files.download(saw.id, manual.id))).toBe("NotFound");
        expect(yield* refusalOf(files.remove(saw.id, manual.id))).toBe("NotFound");
        // An attachment of something else that has the asset's id.
        const other = yield* Attachments.Attachments.use((attachments) =>
          attachments.add({ entity: { entityKind: "Ticket", entityId: drill.id }, ...upload(1) }),
        );
        expect(yield* refusalOf(files.download(drill.id, other.id))).toBe("NotFound");

        yield* assets.archive(drill.id);
        expect(yield* refusalOf(files.add(drill.id, upload(1)))).toBe("InvalidTransition");
        expect(yield* refusalOf(files.remove(drill.id, manual.id))).toBe("InvalidTransition");
        expect((yield* files.list(drill.id)).items).toEqual([manual]);
        yield* assets.restore(drill.id);
        yield* files.remove(drill.id, manual.id);
        expect((yield* files.list(drill.id)).items).toEqual([]);
        expect(yield* refusalOf(files.download(drill.id, manual.id))).toBe("NotFound");
      }).pipe(inCompany),
    );
  });

  layer(servicesOn(database, []))(`assets of a host that allows no look-up, ${name}`, (it) => {
    it.effect("are unavailable where they ask for one", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        yield* newAsset("Drill", { place: depot });
        const workshop = yield* newDepartment("SHOP");
        expect(yield* refusalOf(newAsset("Saw", { departmentId: workshop.id }))).toBe(
          "Unavailable",
        );
      }).pipe(inCompany),
    );
  });
};
