import { layer } from "@effect/vitest";
import * as AttributeImporter from "@thomasfosterau/effect-biz/catalogue/AttributeImporter";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as CategoryImporter from "@thomasfosterau/effect-biz/catalogue/CategoryImporter";
import * as PriceListImporter from "@thomasfosterau/effect-biz/catalogue/PriceListImporter";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as ProductImporter from "@thomasfosterau/effect-biz/catalogue/ProductImporter";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProductImporter from "@thomasfosterau/effect-biz/catalogue/SupplierProductImporter";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as UnitImporter from "@thomasfosterau/effect-biz/catalogue/UnitImporter";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import { read, saved, wrongWith } from "../importing.fixtures.ts";
import { implementationOf, StandIn } from "../provider.fixtures.ts";
import { as, AUD, decimal, money, percent, quantity } from "./fixtures.ts";

const services = Layer.mergeAll(
  Layer.effect(Units.Units, Effect.map(implementationOf<Units.Service>("Units"), Units.Units.of)),
  Layer.effect(
    Categories.Categories,
    Effect.map(implementationOf<Categories.Service>("Categories"), Categories.Categories.of),
  ),
  Layer.effect(
    Attributes.Attributes,
    Effect.map(implementationOf<Attributes.Service>("Attributes"), Attributes.Attributes.of),
  ),
  Layer.effect(
    Products.Products,
    Effect.map(implementationOf<Products.Service>("Products"), Products.Products.of),
  ),
  Layer.effect(
    SupplierProducts.SupplierProducts,
    Effect.map(
      implementationOf<SupplierProducts.Service>("SupplierProducts"),
      SupplierProducts.SupplierProducts.of,
    ),
  ),
  Layer.effect(
    PriceLists.PriceLists,
    Effect.map(implementationOf<PriceLists.Service>("PriceLists"), PriceLists.PriceLists.of),
  ),
  Layer.effect(
    PriceListItems.PriceListItems,
    Effect.map(
      implementationOf<PriceListItems.Service>("PriceListItems"),
      PriceListItems.PriceListItems.of,
    ),
  ),
).pipe(Layer.provideMerge(StandIn.layer));

const uuid = (last: number) => `0190a6e4-1c2d-7abc-8def-00000000000${last}`;
const [id, other, third] = [uuid(1), uuid(2), uuid(3)] as const;

/** Why a service was not asked to save a row, by the field. */
const refusalOf = (importer: Importer.Importer, cells: Importer.Cells, how: How) =>
  Effect.map(Effect.flip(saved(importer, cells, how)), (error) =>
    "issues" in error && Array.isArray(error.issues) ? error.issues[0].path : error,
  );

type How = Parameters<typeof saved>[2];

layer(services)("importers of the catalogue", (it) => {
  describe("units, categories and attributes", () => {
    it.effect("gives a unit what the file leaves out, and never changes what it is worth", () =>
      Effect.gen(function* () {
        const importer = yield* UnitImporter.units;
        const row = { code: "BAR", name: "Tray", category: "package" };
        const made = yield* saved(importer, row, { answer: { id }, isNew: true });
        expect(made.given).toEqual([{ ...row, factor: decimal("1"), decimals: 0 }]);
        const changed = yield* saved(
          importer,
          { ...row, factor: "3", decimals: "2" },
          { ids: {}, answer: { id } },
        );
        expect(changed.given).toEqual([id, { name: "Tray", decimals: 2 }]);
        expect(wrongWith(importer, { ...row, decimals: "1.5" })).toEqual(["decimals"]);
      }),
    );

    it.effect("keeps an attribute's values that a file leaves out", () =>
      Effect.gen(function* () {
        const importer = yield* AttributeImporter.attributes;
        const row = { id: "size", name: "Size", values: "S=Small; M" };
        const made = yield* saved(importer, row, { answer: { id }, isNew: true });
        const [small, medium] = [
          { code: "S", name: "Small" },
          { code: "M", name: "M" },
        ];
        expect(made.given).toEqual([{ name: "Size", values: [small, medium] }]);
        const large = { code: "L", name: "Large" };
        const stored = { id, values: [large, { code: "S", name: "S" }] };
        const changed = yield* saved(importer, row, { answer: stored });
        expect(changed.given).toEqual([id, { name: "Size", values: [large, small, medium] }]);
      }),
    );

    it.effect("moves a category only where the file says what it is within", () =>
      Effect.gen(function* () {
        const importer = yield* CategoryImporter.categories;
        const row = { id: "hot", name: "Hot" };
        const how = { ids: { parent: other }, answer: { id } };
        const made = yield* saved(importer, { ...row, parent: "drinks" }, { ...how, isNew: true });
        expect(made.given).toEqual([{ name: "Hot", parentId: other }]);
        const named = yield* saved(importer, row, { answer: { id } });
        expect(named.given).toEqual([id, { name: "Hot" }]);
        const moved = yield* saved(importer, { ...row, parent: "" }, { answer: { id } });
        expect(moved.given).toEqual([id, { name: "Hot", parentId: Option.none() }]);
      }),
    );
  });

  describe("products", () => {
    const row = { id: "P1", name: "Coffee" };
    const plain = {
      id,
      kind: "stocked",
      status: "active",
      axes: [],
      variants: [{ id: other, options: [] }],
    };

    it.effect("makes an active product, counted by the each, of a name alone", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        const made = yield* saved(importer, row, { answer: { id }, isNew: true });
        expect(made.given).toEqual([
          {
            name: "Coffee",
            kind: "stocked",
            baseUnit: "EA",
            isActive: true,
            packs: [],
            tracking: { mode: "none", hasExpiry: false },
          },
        ]);
      }),
    );

    it.effect("makes a product of all that a file says", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        const made = yield* saved(
          importer,
          {
            ...row,
            kind: "consumable",
            isActive: "no",
            isSellable: "no",
            category: "hot",
            baseUnit: "KGM",
            packs: "XBX=12",
            tracking: "lot",
            hasExpiry: "yes",
            sku: "COF-1",
            barcodes: "XBX=OLD-77",
            weight: "1.5",
            weightUnit: "KGM",
          },
          { ids: { category: other }, answer: { id }, isNew: true },
        );
        expect(made.given).toEqual([
          {
            name: "Coffee",
            kind: "consumable",
            isActive: false,
            isSellable: false,
            categoryId: other,
            baseUnit: "KGM",
            packs: [{ unit: "XBX", factor: decimal("12") }],
            tracking: { mode: "lot", hasExpiry: true },
            sku: "COF-1",
            barcodes: [{ kind: "internal", value: "OLD-77", unit: "XBX" }],
            weight: quantity("1.5", "KGM"),
          },
        ]);

        const several = yield* saved(
          importer,
          { ...row, attribute1: "size", values1: "S; M", skuPrefix: "TS" },
          { ids: { attribute1: third }, answer: { id }, isNew: true },
        );
        expect(several.given).toEqual([
          expect.objectContaining({
            axes: [{ attributeId: third, values: ["S", "M"] }],
            skuPrefix: "TS",
          }),
        ]);
      }),
    );

    it.effect("says which columns of a row don't fit together", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        expect(wrongWith(importer, { ...row, kind: "kit" })).toEqual(["kind"]);
        expect(wrongWith(importer, { ...row, weight: "2" })).toEqual(["weightUnit"]);
        expect(wrongWith(importer, { ...row, hasExpiry: "yes" })).toEqual(["tracking"]);
        expect(wrongWith(importer, { ...row, attribute1: "size" })).toEqual(["values1"]);
        const both = { ...row, attribute1: "size", values1: "S", sku: "TS" };
        expect(wrongWith(importer, both)).toEqual(["sku"]);
      }),
    );

    it.effect("moves a product on in its life only where the file says so", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        const asked = (isActive: string, status: string) =>
          Effect.map(
            saved(
              importer,
              { ...row, ...(isActive && { isActive }) },
              { answer: { ...plain, status } },
            ),
            (each) => each.asked.slice(3),
          );
        const kept = yield* saved(importer, row, { answer: plain });
        expect(kept.asked).toEqual(["Products.get", "Products.update", "Products.updateVariant"]);
        expect(kept.given).toEqual([id, other, {}]);
        expect(yield* asked("yes", "active")).toEqual([]);
        expect(yield* asked("yes", "draft")).toEqual(["Products.activate"]);
        expect(yield* asked("no", "active")).toEqual(["Products.discontinue"]);
        expect(yield* asked("no", "draft")).toEqual([]);
      }),
    );

    it.effect("clears what the file has an empty cell for", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        const cleared = yield* saved(
          importer,
          { ...row, sku: "", barcodes: "", weight: "", packs: "", tracking: "", category: "" },
          { answer: plain },
        );
        expect(cleared.given).toEqual([
          id,
          other,
          { sku: Option.none(), barcodes: [], weight: Option.none() },
        ]);
      }),
    );

    it.effect("makes new variants only of new values, and refuses what can't change", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        const axes = [{ attributeId: third, values: ["S", "M"] }];
        const answer = { ...plain, axes };
        const cells = { ...row, attribute1: "size", values1: "S; M" };
        const ids = { attribute1: third };
        const same = yield* saved(importer, cells, { ids, answer });
        expect(same.asked).toEqual(["Products.get", "Products.update"]);
        const grown = yield* saved(
          importer,
          { ...cells, values1: "S; M; L", skuPrefix: "TS" },
          { ids, answer },
        );
        expect(grown.given).toEqual([
          id,
          { axes: [{ attributeId: third, values: ["S", "M", "L"] }], skuPrefix: "TS" },
        ]);
        expect(yield* refusalOf(importer, { ...row, sku: "TS" }, { answer })).toEqual(["sku"]);
        expect(yield* refusalOf(importer, { ...row, kind: "service" }, { answer })).toEqual([
          "kind",
        ]);
      }),
    );

    it.effect("looks for a product by its SKU and its barcodes, and by nothing else", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.products;
        const found = (cells: Importer.Cells) =>
          Effect.flatMap(Effect.fromResult(read(importer, cells)), (reading) =>
            reading.match({}).pipe(as("ana")),
          );
        yield* StandIn.answering({ items: [{ id }] });
        expect(yield* found(row)).toEqual([]);
        expect(yield* found({ ...row, sku: "COF-1", barcodes: "OLD-77" })).toEqual([id]);
      }),
    );

    it.effect("names a variant by its options in any order, and always the same one", () =>
      Effect.gen(function* () {
        const importer = yield* ProductImporter.variants;
        const variant = (variantId: string, ...values: ReadonlyArray<string>) => ({
          id: variantId,
          options: values.map((value) => ({ value })),
        });
        const answer = { id, variants: [variant(other, "S", "RED"), variant(third, "M", "RED")] };
        const cells = { id: "TS-M", product: "P2", options: "RED; M", isRetired: "yes" };
        const how = { ids: { product: id }, answer };
        const made = yield* saved(importer, { ...cells, sku: "TS-M" }, { ...how, isNew: true });
        expect(made.given).toEqual([id, third, { sku: Option.some("TS-M"), isRetired: true }]);
        const isNew = true;
        const unclear = { ...cells, options: "RED" };
        expect(yield* refusalOf(importer, unclear, { ...how, isNew })).toEqual(["options"]);
        // It was `id`'s, and `saved` says that the row was saved as that.
        expect(yield* refusalOf(importer, cells, how)).toEqual(["options"]);
      }),
    );
  });

  describe("suppliers' terms", () => {
    const row = { supplier: "S1", variant: "COF-1", price: "120", currency: "AUD" };
    const how = { ids: { supplier: other, variant: third }, answer: { id, prices: [] } };

    it.effect("gives a price the days that the row says", () =>
      Effect.gen(function* () {
        const importer = yield* SupplierProductImporter.supplierProducts;
        const made = yield* saved(
          importer,
          { ...row, unit: "XBX", leadTimeDays: "5", validFrom: "2026-01-01" },
          { ...how, isNew: true },
        );
        expect(made.given).toEqual([
          {
            supplierId: other,
            variantId: third,
            unit: "XBX",
            leadTimeDays: 5,
            prices: [{ price: money("120"), validity: { from: "2026-01-01" } }],
          },
        ]);
        expect(wrongWith(importer, { ...row, currency: "" })).toEqual(["currency"]);
        const ended = { ...row, validFrom: "2026-02-01", validUntil: "2026-01-01" };
        expect(wrongWith(importer, ended)).toEqual(["validUntil"]);
      }),
    );

    it.effect("keeps the prices for larger quantities, and in other currencies", () =>
      Effect.gen(function* () {
        const importer = yield* SupplierProductImporter.supplierProducts;
        const kept = [
          { price: money("90"), minimumQuantity: decimal("10"), validity: {} },
          { price: money("80", Currency.make("USD")), validity: {} },
        ];
        const answer = { id, prices: [{ price: money("100"), validity: {} }, ...kept] };
        const changed = yield* saved(
          importer,
          { ...row, supplierSku: "", isPreferred: "yes" },
          { ...how, answer },
        );
        expect(changed.given).toEqual([
          id,
          {
            supplierSku: Option.none(),
            isPreferred: true,
            prices: [...kept, { price: money("120"), validity: {} }],
          },
        ]);
      }),
    );
  });

  describe("price lists", () => {
    const row = { id: "retail", name: "Retail", currency: "AUD", isTaxInclusive: "no" };
    const audience = { customerIds: [third], groups: ["trade"], channels: [] };
    const answer = { id, currency: AUD, isTaxInclusive: false, audience };

    it.effect("makes a list for whom a row says, over another list", () =>
      Effect.gen(function* () {
        const importer = yield* PriceListImporter.priceLists;
        const made = yield* saved(
          importer,
          {
            ...row,
            customer: "C1",
            channels: "web",
            base: "cost",
            adjustment: "-10",
            priority: "2",
          },
          { ids: { customer: other, base: third }, answer, isNew: true },
        );
        expect(made.given).toEqual([
          {
            name: "Retail",
            currency: "AUD",
            isTaxInclusive: false,
            validity: {},
            audience: { customerIds: [other], groups: [], channels: ["web"] },
            priority: 2,
            base: { priceListId: third, adjustment: percent("-10") },
          },
        ]);
        expect(wrongWith(importer, { ...row, adjustment: "5" })).toEqual(["base"]);
        expect(wrongWith(importer, { ...row, base: "x", adjustment: "-101" })).toEqual([
          "adjustment",
        ]);
      }),
    );

    it.effect("changes whom it is for only where the file says so", () =>
      Effect.gen(function* () {
        const importer = yield* PriceListImporter.priceLists;
        const still = yield* saved(importer, row, { answer });
        expect(still.given).toEqual([id, { name: "Retail", audience }]);
        const more = yield* saved(
          importer,
          { ...row, customer: "C1", groups: "", base: "", validFrom: "2026-01-01" },
          { ids: { customer: other }, answer },
        );
        expect(more.given).toEqual([
          id,
          {
            name: "Retail",
            audience: { customerIds: [third, other], groups: [], channels: [] },
            validity: { from: "2026-01-01" },
            base: Option.none(),
          },
        ]);
        const nobody = yield* saved(importer, { ...row, customer: "" }, { answer });
        expect(nobody.given[1]).toMatchObject({ audience: { customerIds: [] } });
        const taxed = { ...row, isTaxInclusive: "yes" };
        expect(yield* refusalOf(importer, taxed, { answer })).toEqual(["isTaxInclusive"]);
      }),
    );

    it.effect("adds a break to the price that a thing has, or makes one", () =>
      Effect.gen(function* () {
        const importer = yield* PriceListImporter.prices;
        const cells = { priceList: "retail", product: "P1", from: "10", price: "9" };
        const ids = { priceList: third, product: other };
        const fixed = (from: string, price: string) => ({
          from: decimal(from),
          pricing: { _tag: "Fixed", price: money(price) },
        });
        const nothing = { ...answer, baseUnit: "KGM", items: [] };
        const made = yield* saved(importer, cells, { ids, answer: nothing, isNew: true });
        expect(made.given).toEqual([
          {
            priceListId: third,
            targetKind: "product",
            targetId: other,
            unit: "KGM",
            breaks: [fixed("10", "9")],
          },
        ]);
        const breaks = [fixed("0", "12"), fixed("10", "10"), fixed("20", "8")];
        const changed = yield* saved(
          importer,
          { ...cells, unit: "EA" },
          { ids, answer: { ...answer, items: [{ id, breaks }] } },
        );
        expect(changed.given).toEqual([
          id,
          { breaks: [fixed("0", "12"), fixed("10", "9"), fixed("20", "8")] },
        ]);
      }),
    );

    it.effect("takes a discount or a markup in place of a price, and the unit of a variant", () =>
      Effect.gen(function* () {
        const importer = yield* PriceListImporter.prices;
        const cells = { priceList: "retail", variant: "COF-1" };
        const ids = { priceList: third, variant: other };
        const pricing = (way: Importer.Cells) =>
          saved(importer, { ...cells, ...way, unit: "EA" }, { ids, answer: { id, items: [] } });
        const off = yield* pricing({ discount: "5" });
        expect(off.given[0]).toMatchObject({
          breaks: [{ from: decimal("0"), pricing: { _tag: "OffBase", discount: percent("5") } }],
        });
        const plus = yield* pricing({ markup: "40" });
        expect(plus.given[0]).toMatchObject({
          breaks: [{ pricing: { _tag: "CostPlus", markup: percent("40") } }],
        });
        const gone = { ids, answer: { ...answer, items: [] } };
        expect(yield* refusalOf(importer, { ...cells, price: "1" }, gone)).toEqual(["variant"]);
        expect(Result.isFailure(read(importer, { ...cells, price: "1", markup: "2" }))).toBe(true);
        expect(wrongWith(importer, { ...cells, product: "P1", price: "1" })).toEqual(["variant"]);
        expect(wrongWith(importer, { priceList: "retail", category: "hot", price: "1" })).toEqual([
          "unit",
        ]);
      }),
    );
  });
});
