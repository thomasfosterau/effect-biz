/** What suppliers' terms and kits do, whatever stores their data. */
import { expect } from "vite-plus/test";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as SupplierProductSubscriber from "../../src/catalogue/SupplierProductSubscriber.ts";
import {
  as,
  AUD,
  day,
  decimal,
  handleAll,
  money,
  newProduct,
  newSupplier,
  quantity,
  refusalsOf,
  show,
  stocked,
  unit,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const offered = Array.map(
  ({ quantity: ordered, unitPrice, total, isLastPrice, expectedOn }: SupplierProduct.Offer) =>
    [
      show(ordered),
      show(unitPrice),
      show(total),
      ...(isLastPrice ? ["last price"] : []),
      ...Option.toArray(expectedOn),
    ].join(", "),
);

const listed = { _tag: "Listed" } as const;

const part = (variantId: Product.VariantId, amount: string, code = "EA") => ({
  choices: [{ variantId, quantity: quantity(amount, code) }] as const,
});

export const suppliesSuite = <E>(storage: Storage<E>): void => {
  suite("suppliers' terms", storage, (test) => {
    test("offers what each supplier would sell on a day, the preferred first", () =>
      Effect.gen(function* () {
        const terms = yield* SupplierProducts.SupplierProducts;
        const { variantId } = yield* newProduct("Bolt", {
          packs: [{ unit: unit("XBX"), factor: decimal("100") }],
          purchaseUnit: unit("XBX"),
        });
        // Turned to last; sells by the each.
        yield* terms.create({
          supplierId: yield* newSupplier("Corner shop"),
          variantId,
          unit: unit("EA"),
          prices: [{ price: money("0.5"), validity: {} }],
          priority: 9,
        });
        // Their box holds 50, and they sell at least 4 boxes, by twos.
        yield* terms.create({
          supplierId: yield* newSupplier("Bolts Direct"),
          variantId,
          contents: decimal("50"),
          minimumQuantity: decimal("4"),
          multiple: decimal("2"),
          leadTimeDays: 30,
          isPreferred: true,
          priority: 10,
          prices: [
            { price: money("10"), validity: { until: day("2026-06-30") } },
            { price: money("11"), validity: { from: day("2026-07-01") } },
            { price: money("8"), minimumQuantity: decimal("6"), validity: {} },
            { price: money("1", Currency.make("USD")), validity: {} },
          ],
        });
        const offersOf = (amount: string, on: string) =>
          Effect.map(
            terms.offers({ variantId, quantity: quantity(amount), currency: AUD, on: day(on) }),
            offered,
          );
        expect(yield* offersOf("60", "2026-06-30")).toEqual([
          "4 XBX, 10 AUD, 40 AUD, 2026-07-30",
          "60 EA, 0.5 AUD, 30 AUD",
        ]);
        expect((yield* offersOf("60", "2026-07-01"))[0]).toBe("4 XBX, 11 AUD, 44 AUD, 2026-07-31");
        // 201 is over 4 boxes: 5, so 6, which the lower price starts at.
        expect((yield* offersOf("201", "2026-06-01"))[0]).toBe("6 XBX, 8 AUD, 48 AUD, 2026-07-01");
        expect(yield* terms.forVariant(variantId)).toHaveLength(2);
      }).pipe(as("ana")));

    test("falls back to what was last paid, and leaves out who has no price", () =>
      Effect.gen(function* () {
        const terms = yield* SupplierProducts.SupplierProducts;
        const { id, variantId } = yield* newProduct("Nut");
        const supplierId = yield* newSupplier("Nuts");
        const entered = yield* terms.create({ supplierId, variantId });
        const request = {
          variantId,
          quantity: quantity("1", "DZN"),
          currency: AUD,
          on: day("2026-01-01"),
        };
        expect(yield* terms.offers(request)).toEqual([]);
        yield* terms.update(entered.id, {
          lastPrice: Option.some({ price: money("2"), on: day("2025-12-01") }),
        });
        expect(offered(yield* terms.offers(request))).toEqual(["12 EA, 2 AUD, 24 AUD, last price"]);
        const products = yield* Products.Products;
        yield* products.discontinue(id);
        expect(
          yield* refusalsOf([
            terms.offers(request),
            terms.create({ supplierId, variantId, unit: unit("KGM") }),
            terms.create({ supplierId, variantId, contents: decimal("2") }),
            as("lee")(terms.offers(request)),
          ]),
        ).toEqual([
          "catalogue.not-purchasable",
          "catalogue.undefined-conversion",
          "ValidationError",
          "Forbidden",
        ]);
        yield* handleAll(yield* SupplierProductSubscriber.archiveDiscontinued);
        expect(yield* terms.forVariant(variantId)).toEqual([]);
      }).pipe(as("ana")));

    test("follows a supplier that is merged", () =>
      Effect.gen(function* () {
        const terms = yield* SupplierProducts.SupplierProducts;
        const parties = yield* Parties.Parties;
        const { variantId } = yield* newProduct("Washer");
        const [kept, merged] = [yield* newSupplier("Kept"), yield* newSupplier("Merged")];
        yield* terms.create({ supplierId: merged, variantId });
        yield* parties.merge(kept, [merged]);
        yield* handleAll(yield* SupplierProductSubscriber.repointMerged);
        yield* terms.create({ supplierId: merged, variantId, priority: 1 });
        const { items } = yield* terms.find({ eq: { supplierId: kept } });
        expect(items).toHaveLength(2);
      }).pipe(as("ana")));
  });

  suite("kits", storage, (test) => {
    /** A desk of a top and four legs, and an office of two desks, a chair to choose and perhaps a lamp. */
    const newOffice = Effect.fnUntraced(function* () {
      const top = yield* newProduct("Top");
      const leg = yield* newProduct("Leg", {
        packs: [{ unit: unit("XBX"), factor: decimal("4") }],
      });
      const wool = yield* newProduct("Wool chair");
      const oak = yield* newProduct("Oak chair");
      const lamp = yield* newProduct("Lamp");
      const desk = yield* newProduct("Desk", {
        kit: {
          components: [part(top.variantId, "1"), part(leg.variantId, "1", "XBX")],
          pricing: listed,
        },
      });
      const { product, id, variantId } = yield* newProduct("Office", {
        kit: {
          components: [
            part(desk.variantId, "2"),
            {
              choices: [
                { variantId: wool.variantId, quantity: quantity("2") },
                { variantId: oak.variantId, quantity: quantity("1") },
              ],
            },
            { ...part(lamp.variantId, "1"), isOptional: true },
            part(leg.variantId, "1"),
          ],
          pricing: listed,
        },
      });

      const picks = Array.flatMap(Option.toArray(product.kit), ({ components }) =>
        Array.flatMap(components, ({ id: componentId, choices, isOptional }) => {
          if (isOptional) return [{ componentId }];
          return choices.length > 1 ? [{ componentId, variantId: oak.variantId }] : [];
        }),
      );
      return { id, variantId, desk, top, leg, oak, lamp, picks, pickOak: Array.take(picks, 1) };
    });

    test("takes a kit apart, and the kits within it", () =>
      Effect.gen(function* () {
        const kits = yield* Kits.Kits;
        const { variantId, top, leg, oak, lamp, pickOak, picks } = yield* newOffice();
        const lines = yield* kits.explode({
          variantId,
          quantity: quantity("3"),
          selections: picks,
        });
        expect(
          Array.map(lines, ({ variantId: each, quantity: amount }) => [each, show(amount)]),
        ).toEqual([
          [top.variantId, "6 EA"],
          [leg.variantId, "24 EA"],
          [oak.variantId, "3 EA"],
          [lamp.variantId, "3 EA"],
          [leg.variantId, "3 EA"],
        ]);
        const without = yield* kits.explode({
          variantId,
          quantity: quantity("1"),
          selections: pickOak,
        });
        expect(without).toHaveLength(4);
        expect(
          yield* refusalsOf([
            kits.explode({ variantId, quantity: quantity("1") }),
            kits.explode({
              variantId,
              quantity: quantity("1"),
              selections: Array.map(pickOak, (pick) => ({ ...pick, variantId: lamp.variantId })),
            }),
            as("lee")(kits.explode({ variantId, quantity: quantity("1") })),
          ]),
        ).toEqual(["catalogue.choice-required", "catalogue.not-a-choice", "Forbidden"]);
      }).pipe(as("ana")));

    test("has as many kits as its scarcest component allows", () =>
      Effect.gen(function* () {
        const kits = yield* Kits.Kits;
        const { variantId, desk, top, leg, oak, pickOak } = yield* newOffice();
        yield* stocked(top.variantId, "11");
        yield* stocked(oak.variantId, "100");
        // Nine legs to an office, counting its desks' and its own.
        yield* stocked(leg.variantId, "44");
        const free = (id: Product.VariantId) =>
          Effect.map(kits.available(id, pickOak), Option.map(BigDecimal.format));
        expect(yield* free(variantId)).toEqual(Option.some("4"));
        expect(yield* free(desk.variantId)).toEqual(Option.some("11"));
        expect(yield* free(leg.variantId)).toEqual(Option.some("44"));
        const { variantId: advice } = yield* newProduct("Advice", { kind: "service" });
        expect(yield* free(advice)).toEqual(Option.none());
      }).pipe(as("ana")));

    test("refuses a kit that has itself in it, however deep", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { id, variantId, desk, top } = yield* newOffice();
        expect(
          yield* refusalsOf([
            products.update(desk.id, {
              kit: { components: [part(variantId, "1")], pricing: listed },
            }),
            products.update(id, { kit: { components: [part(variantId, "1")], pricing: listed } }),
            products.update(id, {
              kit: { components: [part(top.variantId, "1", "KGM")], pricing: listed },
            }),
            products.update(id, {
              kit: { components: [part(top.variantId, "1")], pricing: listed },
            }),
          ]),
        ).toEqual([
          "catalogue.kit-cycle",
          "catalogue.kit-cycle",
          "catalogue.undefined-conversion",
          "Accepted",
        ]);
      }).pipe(as("ana")));
  });
};
