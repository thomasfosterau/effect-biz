/** What the unit, category, attribute and product services do, whatever stores their data. */
import { eventsOf } from "../../../core/tests/trail.fixtures.ts";
import { expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ProductEvent from "@thomasfosterau/effect-biz/catalogue/ProductEvent";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as UnitEvent from "@thomasfosterau/effect-biz/catalogue/UnitEvent";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import {
  as,
  decimal,
  Hazard,
  newProduct,
  otherTenant,
  quantity,
  refusalsOf,
  show,
  stocked,
  takeEvents,
  unit,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

const skusOf = ({ variants }: Product.Product) =>
  Array.map(
    variants,
    ({ sku, isRetired }) => `${Option.getOrElse(sku, () => "-")}${isRetired ? " (retired)" : ""}`,
  );

const namesOf = ({ items }: { readonly items: ReadonlyArray<{ readonly name: string }> }) =>
  Array.map(items, ({ name }) => name).toSorted();

const sizes = Effect.fnUntraced(function* () {
  const attributes = yield* Attributes.Attributes;
  const size = yield* attributes.create({
    name: "Size",
    values: [
      { code: "S", name: "Small" },
      { code: "L", name: "Large" },
      { code: "XL", name: "Extra large" },
    ],
  });
  const colour = yield* attributes.create({
    name: "Colour",
    values: [
      { code: "RED", name: "Red" },
      { code: "BLU", name: "Blue" },
    ],
  });

  return { size: size.id, colour: colour.id };
});

export const productsSuite = <E>(storage: Storage<E>): void => {
  suite("units", storage, (test) => {
    const bolt = {
      code: unit("BOLT"),
      name: "bolt",
      category: "length",
      factor: decimal("36.576"),
      decimals: 2,
    } as const;

    test("adds a unit of the tenant's own, and converts by it even once archived", () =>
      Effect.gen(function* () {
        const units = yield* Units.Units;
        const { id } = yield* units.create(bolt);
        yield* units.archive(id);
        const metres = yield* units.convert(quantity("2.5", "BOLT"), unit("MTR"));
        expect(show(metres)).toBe("91.44 MTR");
        expect(Array.some(yield* units.all, ({ code }) => code === bolt.code)).toBe(false);
        expect((yield* units.all).length).toBe(Unit.standard.length);
        expect(yield* takeEvents(eventsOf(UnitEvent))).toEqual(["unit.created", "unit.archived"]);
      }).pipe(as("ana")));

    test("refuses a code that is taken, by a standard unit too, but not by another tenant's", () =>
      Effect.gen(function* () {
        const units = yield* Units.Units;
        yield* units.create(bolt);
        expect(
          yield* refusalsOf([
            units.create(bolt),
            units.create({ ...bolt, code: unit("KGM") }),
            as("ana", otherTenant)(units.create(bolt)),
            as("lee")(units.create({ ...bolt, code: unit("OTHER") })),
          ]),
        ).toEqual(["AlreadyExists", "AlreadyExists", "Accepted", "Forbidden"]);
      }).pipe(as("ana")));

    test("converts by the product's own packs", () =>
      Effect.gen(function* () {
        const units = yield* Units.Units;
        const { id } = yield* newProduct("Beans", {
          packs: [{ unit: unit("XBX"), factor: decimal("24") }],
        });
        const each = yield* units.convert(quantity("2", "XBX"), unit("EA"), { productId: id });
        expect(show(each)).toBe("48 EA");
      }).pipe(as("ana")));
  });

  suite("categories", storage, (test) => {
    test("never puts a category within itself", () =>
      Effect.gen(function* () {
        const categories = yield* Categories.Categories;
        const top = yield* categories.create({ name: "Top" });
        const middle = yield* categories.create({ name: "Middle", parentId: top.id });
        const leaf = yield* categories.create({ name: "Leaf", parentId: middle.id });
        expect(
          yield* refusalsOf([
            categories.update(top.id, { parentId: Option.some(leaf.id) }),
            categories.update(top.id, { parentId: Option.some(top.id) }),
            categories.update(leaf.id, { parentId: Option.some(top.id) }),
            categories.update(middle.id, { parentId: Option.none() }),
          ]),
        ).toEqual(["catalogue.category-cycle", "catalogue.category-cycle", "Accepted", "Accepted"]);
      }).pipe(as("ana")));
  });

  suite("products", storage, (test) => {
    test("finds products by their codes, names, category, options and own fields", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const categories = yield* Categories.Categories;
        const { size } = yield* sizes();
        const clothing = yield* categories.create({ name: "Clothing" });
        const shirts = yield* categories.create({ name: "Shirts", parentId: clothing.id });
        const { product: tee } = yield* newProduct("T-shirt", {
          axes: [{ attributeId: size, values: ["S", "L"] }],
          skuPrefix: "TEE",
          categoryId: shirts.id,
          translations: { fr: { name: "Maillot" } },
        });
        const { variantId: glue } = yield* newProduct("Glue_1%", {
          sku: "GLU-1",
          barcodes: [{ kind: "gtin", value: "036000291452" }],
          categoryId: clothing.id,
          extensions: yield* Hazard.of({ class: "flammable" }),
        });
        const { product: set } = yield* newProduct("Repair kit", {
          kit: {
            components: [{ choices: [{ variantId: glue, quantity: quantity("1") }] }],
            pricing: { _tag: "Listed" },
          },
        });
        const found = (query: Products.FindQuery) => Effect.map(products.find(query), namesOf);
        expect(yield* found({ skus: ["tee-l", "nothing"] })).toEqual(["T-shirt"]);
        // The EAN-13 a scanner reads a UPC-A as.
        expect(yield* found({ barcodes: ["0036000291452"] })).toEqual(["Glue_1%"]);
        expect(yield* found({ search: "MAILL" })).toEqual(["T-shirt"]);
        expect(yield* found({ search: "tee-" })).toEqual(["T-shirt"]);
        expect(yield* found({ search: "e_1%" })).toEqual(["Glue_1%"]);
        expect(yield* found({ search: "g%1" })).toEqual([]);
        expect(yield* found({ variantIds: [tee.variants[1]?.id ?? glue, glue] })).toEqual([
          "Glue_1%",
          "T-shirt",
        ]);
        expect(yield* found({ within: clothing.id })).toEqual(["Glue_1%", "T-shirt"]);
        expect(yield* found({ categoryIds: [clothing.id] })).toEqual(["Glue_1%"]);
        expect(yield* found({ option: { attributeId: size, value: "L" } })).toEqual(["T-shirt"]);
        expect(yield* found({ option: { attributeId: size, value: "XL" } })).toEqual([]);
        expect(yield* found({ componentIds: [glue] })).toEqual([set.name]);
        expect(yield* found({ eq: { kind: "kit", status: "active" } })).toEqual([set.name]);
        expect(yield* found({ extensions: [yield* Hazard.where({ class: "flammable" })] })).toEqual(
          ["Glue_1%"],
        );
        expect(yield* as("ana", otherTenant)(found({}))).toEqual([]);
      }).pipe(as("ana")));

    test("generates a variant for each combination, and retires those that are none", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { size, colour } = yield* sizes();
        const { id, product } = yield* newProduct("T-shirt", { sku: "PLAIN" });
        const first = yield* products.generateVariants(id, {
          axes: [
            { attributeId: size, values: ["S", "L"] },
            { attributeId: colour, values: ["RED", "BLU"] },
          ],
          skuPrefix: "TEE",
        });
        expect(skusOf(first)).toEqual([
          "PLAIN (retired)",
          "TEE-S-RED",
          "TEE-S-BLU",
          "TEE-L-RED",
          "TEE-L-BLU",
        ]);
        expect(first.variants[0].id).toBe(product.variants[0].id);
        // The other way about, less a colour and with another size.
        const second = yield* products.generateVariants(id, {
          axes: [
            { attributeId: colour, values: ["RED"] },
            { attributeId: size, values: ["S", "L", "XL"] },
          ],
          skuPrefix: "TEE",
        });
        expect(skusOf(second)).toEqual([
          "PLAIN (retired)",
          "TEE-S-RED",
          "TEE-S-BLU (retired)",
          "TEE-L-RED",
          "TEE-L-BLU (retired)",
          "TEE-RED-XL",
        ]);
        const attributes = yield* Attributes.Attributes;
        expect(
          yield* refusalsOf([
            products.generateVariants(id, { axes: [{ attributeId: size, values: ["XXL"] }] }),
            attributes.update(size, { values: [{ code: "S", name: "Small" }] }),
          ]),
        ).toEqual(["ValidationError", "catalogue.value-removed"]);
      }).pipe(as("ana")));

    test("keeps a configured variant, whatever becomes of its combinations", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { size } = yield* sizes();
        const { id, variantId } = yield* newProduct("Desk", { sku: "DESK" });
        const oak = { configuration: "Top Oak", sku: "DESK-1" };
        const added = yield* products.addConfigured(id, oak, 2);
        expect(
          Option.map(Array.last(added.variants), ({ configuration }) => configuration),
        ).toEqual(Option.some(Option.some("Top Oak")));
        const wider = yield* products.generateVariants(id, {
          axes: [{ attributeId: size, values: ["S"] }],
          skuPrefix: "DESK",
        });
        expect(skusOf(wider)).toEqual(["DESK (retired)", "DESK-1", "DESK-S"]);
        expect((yield* products.get(id)).variants).toEqual(wider.variants);
        const { id: kit } = yield* newProduct("Set", {
          kit: {
            components: [{ choices: [{ variantId, quantity: quantity("1") }] }],
            pricing: { _tag: "Listed" },
          },
        });
        expect(
          yield* refusalsOf([
            products.addConfigured(id, oak),
            products.addConfigured(id, { configuration: "Top Ash" }, 2),
            products.addConfigured(kit, { configuration: "Top Oak" }),
            as("lee")(products.addConfigured(id, { configuration: "Top Ash" })),
          ]),
        ).toEqual([
          "ValidationError",
          "ConcurrencyConflict",
          "catalogue.configured-kit",
          "Forbidden",
        ]);
      }).pipe(as("ana")));

    test("refuses a SKU or barcode that is taken", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { id, variantId } = yield* newProduct("First", {
          sku: "ONE",
          barcodes: [{ kind: "internal", value: "B1" }],
        });
        yield* products.archive(id);
        const { id: other, variantId: others } = yield* newProduct("Second", { sku: "TWO" });
        expect(
          yield* refusalsOf([
            newProduct("Third", { sku: "one" }),
            newProduct("Third", { barcodes: [{ kind: "internal", value: "B1" }] }),
            products.updateVariant(other, others, { sku: Option.some("One") }),
            products.updateVariant(other, others, { sku: Option.some("two") }),
            products.updateVariant(other, variantId, {}),
            newProduct("Third", {
              barcodes: [
                { kind: "gtin", value: "036000291452" },
                { kind: "gtin", value: "0036000291452" },
              ],
            }),
            newProduct("Third", { barcodes: [{ kind: "gtin", value: "036000291453" }] }),
            as("ana", otherTenant)(newProduct("Third", { sku: "ONE" })),
          ]),
        ).toEqual([
          "AlreadyExists",
          "AlreadyExists",
          "AlreadyExists",
          "Accepted",
          "NotFound",
          "ValidationError",
          "ValidationError",
          "Accepted",
        ]);
      }).pipe(as("ana")));

    test("gives one SKU to one of two products created at once", () =>
      Effect.gen(function* () {
        const outcomes = yield* Effect.all(
          Array.map(["A", "B"], (name) =>
            Effect.map(refusalsOf([newProduct(name, { sku: "SAME" })]), Array.join(", ")),
          ),
          { concurrency: 2 },
          // The one that loses waits before it tries again.
        ).pipe(TestClock.withLive);
        expect(Array.sort(outcomes, Order.String)).toEqual(["Accepted", "AlreadyExists"]);
      }).pipe(as("ana")));

    test("fixes how stock is counted and told apart once there is some", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { id, variantId } = yield* newProduct("Milk");
        const byLot = { tracking: { mode: "lot", hasExpiry: true } } as const;
        yield* products.update(id, byLot);
        yield* stocked(variantId, "0");
        expect(
          yield* refusalsOf([
            products.update(id, { tracking: { mode: "none", hasExpiry: false } }),
            products.update(id, { baseUnit: unit("DZN") }),
            products.update(id, { ...byLot, name: "Fresh milk" }),
          ]),
        ).toEqual(["catalogue.stock-exists", "catalogue.stock-exists", "Accepted"]);
      }).pipe(as("ana")));

    test("refuses what does not fit together", () =>
      Effect.gen(function* () {
        const { size } = yield* sizes();
        const { variantId } = yield* newProduct("Part");
        const axes = [{ attributeId: size, values: ["S"] }] as const;
        const component = { choices: [{ variantId, quantity: quantity("1") }] } as const;
        expect(
          yield* refusalsOf([
            newProduct("No such unit", { baseUnit: unit("NOPE") }),
            newProduct("Sold by the litre", { salesUnit: unit("LTR") }),
            newProduct("Bought by the box", { purchaseUnit: unit("XBX") }),
            newProduct("Base unit as a pack", {
              packs: [{ unit: unit("EA"), factor: decimal("2") }],
            }),
            newProduct("Service by lot", {
              kind: "service",
              tracking: { mode: "lot", hasExpiry: false },
            }),
            newProduct("Kit of nothing", { kind: "kit" }),
            newProduct("Stock of parts", {
              kind: "stocked",
              kit: { components: [component], pricing: { _tag: "Listed" } },
            }),
            newProduct("Axes and a SKU", { axes, sku: "ONE" }),
            newProduct("A prefix of nothing", { skuPrefix: "ONE" }),
          ]),
        ).toEqual([
          "catalogue.unknown-unit",
          "catalogue.undefined-conversion",
          "catalogue.undefined-conversion",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "ValidationError",
        ]);
      }).pipe(as("ana")));

    test("records each change once, and nothing for a change that is none", () =>
      Effect.gen(function* () {
        const products = yield* Products.Products;
        const { id, product } = yield* newProduct("Chair");
        const same = yield* products.update(id, { name: "Chair" });
        expect(same.audit.version).toBe(product.audit.version);
        yield* products.discontinue(id);
        expect(
          yield* refusalsOf([
            products.discontinue(id),
            products.update(id, { name: "Stool" }, 1),
            as("lee")(products.update(id, { name: "Stool" })),
          ]),
        ).toEqual(["InvalidTransition", "ConcurrencyConflict", "Forbidden"]);
        yield* products.activate(id);
        yield* products.archive(id);
        yield* products.restore(id);
        expect(yield* takeEvents(eventsOf(ProductEvent))).toEqual([
          "product.created",
          "product.activated",
          "product.discontinued",
          "product.activated",
          "product.archived",
          "product.restored",
        ]);
      }).pipe(as("ana")));
  });
};
