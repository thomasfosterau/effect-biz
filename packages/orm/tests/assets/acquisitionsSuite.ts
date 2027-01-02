import { layer } from "@effect/vitest";
import * as Acquisitions from "@thomasfosterau/effect-biz/assets/Acquisitions";
import type * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import * as AssetRegister from "@thomasfosterau/effect-biz/assets/Assets";
import * as Lots from "@thomasfosterau/effect-biz/inventory/Lots";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import type * as Warehouse from "@thomasfosterau/effect-biz/inventory/Warehouse";
import type * as Withdrawal from "@thomasfosterau/effect-biz/inventory/Withdrawal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import type { On } from "../databases.ts";
import { day } from "../hr/fixtures.ts";
import { booked, compared, newBooks } from "../inventory/books.fixtures.ts";
import {
  amountOf,
  decimal,
  first,
  levelsOf,
  money,
  need,
  newProduct,
  quantity,
  receive,
  refusalOf,
  some,
  takeEvents,
  worthOf,
  type What,
} from "../inventory/fixtures.ts";
import { asLee } from "../sales/fixtures.ts";
import { acquiringOn, inCompany, newAsset } from "./fixtures.ts";

/** Receives goods on one line of a receipt, and gives the two as goods to capitalise. */
const arrive = Effect.fnUntraced(function* (
  { id: warehouseId }: Warehouse.Warehouse,
  { variantId }: What,
  amount: string,
  line: Partial<StockReceipt.LineInput> = {},
) {
  const receipts = yield* Receipts.Receipts;
  const draft = yield* receipts.create({
    warehouseId,
    lines: [{ variantId, quantity: quantity(amount), unitCost: money("1500.35"), ...line }],
  });
  const { id: receiptId, lines } = yield* receipts.post(draft.id);

  return { kind: "receipt" as const, receiptId, lineId: first(lines).id };
});

const inStock = ({ id, defaults }: Warehouse.Warehouse, { variantId }: What, amount: string) => ({
  kind: "stock" as const,
  variantId,
  quantity: quantity(amount),
  warehouseId: id,
  locationId: defaults.stock,
});

const capitalise = (goods: Withdrawal.Goods, input: Partial<Asset.CapitaliseInput> = {}) =>
  Acquisitions.Acquisitions.use((acquisitions) =>
    acquisitions.capitalise({ category: "computers", description: "Laptops", ...input, goods }),
  );

const costOf = ({ cost }: Asset.Asset) =>
  Option.match(cost, { onNone: () => "unknown", onSome: amountOf });

/** What all the assets there ever were cost. */
const total = Effect.map(
  AssetRegister.Assets.use((assets) => assets.find({}, { limit: 100 })),
  ({ items }) =>
    BigDecimal.format(
      BigDecimal.sumAll(
        Array.map(Array.getSomes(Array.map(items, ({ cost }) => cost)), ({ amount }) => amount),
      ),
    ),
);

/** What the splits and merges since it was last asked say of the costs. */
const told = Effect.map(takeEvents(AssetEvent), (events) =>
  Array.map(
    Array.filter(
      events,
      ({ type }) => type === "assets.asset.split" || type === "assets.asset.merged",
    ),
    ({ payload }) => payload,
  ),
);

/** Making assets of stock, and dividing and joining them, on one database. */
export const acquisitionsSuite = <E>({ name, database, guard }: On<E>): void => {
  layer(acquiringOn(database), { buildPerTest: true })(`acquisitions, ${name}`, (it) => {
    it.effect("make one asset of a receipt's line, which is no expense", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug: laptop } = yield* newBooks();
        const goods = yield* arrive(sydney, laptop, "3");
        yield* arrive(sydney, laptop, "1", { unitCost: money("900") });
        yield* booked();
        yield* takeEvents(AssetEvent);

        // Lee may do nothing with stock himself.
        const asset = yield* asLee(capitalise(goods));
        expect(yield* capitalise(goods, { description: "Again" })).toEqual(asset);
        expect([costOf(asset), asset.acquiredOn]).toEqual([
          "4501.05",
          Option.some(day("1970-01-01")),
        ]);
        expect(yield* worthOf(laptop)).toBe("1 worth 900");
        expect(yield* booked()).toEqual(["Stock: issue | capitalised 4501.05 | stock -4501.05"]);
        expect(yield* compared()).toEqual(["900", "900", 0]);
        expect(
          Array.map(yield* takeEvents(AssetEvent), ({ type, payload }) => [type, payload]),
        ).toMatchObject([
          ["assets.asset.created", {}],
          [
            "assets.asset.capitalised",
            {
              category: "computers",
              cost: { amount: "4501.05", currency: "AUD" },
              on: "1970-01-01",
              postingId: some(asset.postingId),
              receiptLineId: goods.lineId,
            },
          ],
        ]);

        const back = Stock.Stock.use((stock) =>
          stock.reverse({ postingId: some(asset.postingId) }),
        );
        expect(yield* refusalOf(back)).toBe("inventory.posted-by-document");
      }).pipe(inCompany),
    );

    it.effect("make one asset of a line that two callers want at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newBooks();
        const goods = yield* arrive(sydney, mug, "3");
        const [asset, same] = yield* Effect.all([capitalise(goods), capitalise(goods)], {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(same).toEqual(asset);
        expect(yield* levelsOf(mug)).toEqual([]);
      }).pipe(inCompany),
    );

    it.effect("take a serial number with them, and no goods but those there are", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney } = yield* newBooks();
        const laptop = yield* newProduct("Laptop", {
          tracking: { mode: "serial", hasExpiry: false },
        });
        yield* arrive(sydney, laptop, "1", { lot: { code: "SN-1" } });
        const { items: lots } = yield* Lots.Lots.use(({ find }) => find({}));
        const goods = { ...inStock(sydney, laptop, "1"), lotId: first(lots).id };
        // What is refused leaves the goods where they were.
        expect(yield* refusalOf(capitalise(goods, { serialNumber: "SN-2" }))).toBe(
          "ValidationError",
        );
        expect(yield* refusalOf(capitalise(goods, { acquiredOn: day("1970-01-02") }))).toBe(
          "ValidationError",
        );
        expect(yield* worthOf(laptop)).toBe("1 worth 1500.35");

        expect((yield* capitalise(goods)).serialNumber).toEqual(Option.some("SN-1"));
        expect(yield* refusalOf(capitalise(goods))).toBe("inventory.serial-elsewhere");
        expect(
          some(first((yield* Lots.Lots.use(({ find }) => find({}))).items).whereabouts),
        ).toMatchObject({ status: "removed" });
      }).pipe(inCompany),
    );

    it.effect("want goods that were accepted, are the company's and are nobody's yet", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newBooks();
        const receipts = yield* Receipts.Receipts;
        const held = yield* arrive(sydney, mug, "3", { outcome: "held" });
        const inspect = (input: { readonly accepted?: string; readonly rejected?: string }) =>
          receipts.inspect(held.receiptId, {
            lines: [
              {
                lineId: held.lineId,
                accepted: decimal(input.accepted ?? "0"),
                rejected: decimal(input.rejected ?? "0"),
              },
            ],
          });
        expect(yield* refusalOf(capitalise(held))).toBe("inventory.not-accepted");
        yield* inspect({ accepted: "2" });
        expect(yield* refusalOf(capitalise(held))).toBe("inventory.not-accepted");
        yield* inspect({ rejected: "1" });
        expect(yield* refusalOf(inCompany(capitalise(held)))).toBe("NotFound");

        yield* need(sydney, mug, "SO-1", "1");
        expect(yield* refusalOf(capitalise(held))).toBe("inventory.stock-reserved");
        yield* receive(sydney, mug, "1", "1500.35");
        expect(costOf(yield* capitalise(held))).toBe("3000.7");
        expect(yield* levelsOf(mug)).toEqual(["1 (0)", "1 (1)"]);
      }).pipe(inCompany),
    );

    it.effect("want a cost that is known", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { sydney, mug } = yield* newBooks({ negativeStock: "allow" });
        yield* receive(sydney, mug, "1");
        expect(yield* refusalOf(capitalise(inStock(sydney, mug, "2")))).toBe(
          "inventory.cost-unknown",
        );
        expect(yield* worthOf(mug)).toBe("1 worth 4");
      }).pipe(inCompany),
    );

    it.effect("keep what assets cost the same, however they are split, merged and sold", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const { sydney, mug } = yield* newBooks();
        const truck = yield* capitalise(yield* arrive(sydney, mug, "3"), { category: "vehicles" });
        const spare = yield* newAsset("Spare", {
          cost: money("0.01"),
          placedOn: day("1969-12-01"),
        });
        expect(yield* total).toBe("4501.06");
        const take = (from: Asset.Asset, description: string, cost: string) =>
          assets.split(from.id, { description, cost: money(cost), category: "parts" });

        const engine = yield* take(truck, "Engine", "1000.33");
        expect(yield* told).toMatchObject([
          { cost: { amount: "3500.72" }, part: { assetId: engine.id, category: "parts" } },
        ]);
        const pump = yield* take(engine, "Pump", "0.34");
        const crane = yield* assets.split(truck.id, {
          description: "Crane",
          cost: money("2000"),
          as: "separate",
        });
        expect(yield* total).toBe("4501.06");
        expect([engine.parentId, pump.parentId, crane.parentId, crane.category]).toEqual([
          Option.some(truck.id),
          Option.some(engine.id),
          Option.none(),
          "vehicles",
        ]);

        // The pump stays, as a part of what the engine is now part of.
        yield* takeEvents(AssetEvent);
        const merged = yield* assets.merge(crane.id, { from: [engine.id, spare.id] });
        expect(costOf(merged)).toBe("3000");
        expect(yield* told).toMatchObject([
          {
            assetId: crane.id,
            cost: { amount: "3000" },
            from: [
              { assetId: engine.id, cost: { amount: "999.99" } },
              { assetId: spare.id, cost: { amount: "0.01" } },
            ],
          },
        ]);
        expect(yield* assets.placementOn(spare.id, day("1970-01-02"))).toEqual(Option.none());
        expect((yield* assets.get(pump.id)).parentId).toEqual(Option.some(crane.id));
        expect(yield* total).toBe("4501.06");

        yield* assets.dispose(crane.id, { method: "sale", proceeds: money("5") });
        expect((yield* assets.get(pump.id)).status).toBe("disposed");
        expect(costOf(yield* assets.get(truck.id))).toBe("1500.72");
        expect(yield* total).toBe("4501.06");
      }).pipe(inCompany),
    );

    it.effect("refuse to divide or join what would not add up", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const assets = yield* AssetRegister.Assets;
        const placedOn = day("1969-12-10");
        const truck = yield* newAsset("Truck", { cost: money("100"), placedOn });
        const unknown = yield* newAsset("Unknown", { placedOn });
        const split = (of: Asset.Asset, input: Partial<Asset.SplitInput>) =>
          assets.split(of.id, { description: "Part", ...input });
        const merge = (into: Asset.Asset, ...from: Array.NonEmptyArray<Asset.Asset>) =>
          assets.merge(into.id, { from: Array.map(from, ({ id }) => id) });

        const refused = [
          split(truck, { cost: money("100.01") }),
          split(truck, { cost: money("1.001") }),
          split(truck, {}),
          split(unknown, { cost: money("1") }),
          split(truck, { cost: money("1"), on: day("1969-12-09") }),
          merge(truck, unknown),
        ];
        expect(yield* Effect.forEach(refused, refusalOf, { concurrency: 1 })).toEqual(
          Array.replicate("ValidationError", 6),
        );
        const elsewhere = inCompany(Effect.flatMap(newAsset("Van"), (van) => merge(van, truck)));
        expect(yield* refusalOf(elsewhere)).toBe("ValidationError");
        expect(yield* total).toBe("100");

        const part = yield* split(truck, { cost: money("100") });
        expect(yield* refusalOf(merge(part, truck))).toBe("assets.parent-cycle");
        expect(yield* refusalOf(merge(truck, truck))).toBe("assets.parent-cycle");
        expect(yield* refusalOf(assets.update(part.id, { cost: Option.some(money("1")) }))).toBe(
          "assets.cost-derived",
        );

        expect(yield* refusalOf(assets.archive(part.id))).toBe("assets.cost-derived");

        yield* merge(truck, part);
        expect(yield* refusalOf(assets.update(part.id, { description: "Gone" }))).toBe(
          "InvalidTransition",
        );
        expect(yield* refusalOf(merge(truck, part))).toBe("InvalidTransition");
        expect(yield* refusalOf(newAsset("Bolt", { parentId: part.id }))).toBe("ValidationError");
      }).pipe(inCompany),
    );
  });
};
