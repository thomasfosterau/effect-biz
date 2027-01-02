/** The commands the flow of `Api.test.ts` passes by, on each surface: each reaches its own, at the version it names. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import { clients, host, signIn, user } from "./Api.fixtures.ts";
import {
  as,
  AUD,
  day,
  decimal,
  money,
  newProduct,
  newSupplier,
  percent,
  quantity,
  show,
  unit,
} from "./fixtures.ts";

const fixed = (price: string) =>
  [{ from: decimal("0"), pricing: { _tag: "Fixed", price: money(price) } }] as const;

/** One of everything. */
const newStock = Effect.fnUntraced(function* () {
  const { id, variantId } = yield* newProduct("Mug", { sku: "MUG" });
  const list = yield* PriceLists.PriceLists.use((lists) =>
    lists.create({ name: "Retail", currency: AUD, isTaxInclusive: false }),
  );

  return {
    productId: id,
    variantId,
    unitId: (yield* Units.Units.use((units) =>
      units.create({
        code: unit("ROLL"),
        name: "Roll",
        category: "count",
        factor: decimal("1"),
        decimals: 0,
      }),
    )).id,
    categoryId: (yield* Categories.Categories.use((categories) =>
      categories.create({ name: "Home" }),
    )).id,
    attributeId: (yield* Attributes.Attributes.use((attributes) =>
      attributes.create({ name: "Size", values: [{ code: "S", name: "Small" }] }),
    )).id,
    termsId: (yield* SupplierProducts.SupplierProducts.use((terms) =>
      Effect.flatMap(newSupplier("Ace"), (supplierId) =>
        terms.create({
          supplierId,
          variantId,
          unit: unit("EA"),
          prices: [{ price: money("4"), validity: {} }],
        }),
      ),
    )).id,
    listId: list.id,
    itemId: (yield* PriceListItems.PriceListItems.use((items) =>
      items.create({
        priceListId: list.id,
        targetKind: "product",
        targetId: id,
        unit: unit("EA"),
        breaks: fixed("10"),
      }),
    )).id,
    ruleId: (yield* DiscountRules.DiscountRules.use((rules) =>
      rules.create({
        name: "Opening",
        level: "line",
        effect: { _tag: "Percentage", percentage: percent("10") },
        isStackable: true,
      }),
    )).id,
  };
});

/** An entity's version, and whether it is archived. */
const stateOf = ({
  version,
  archivedAt,
}: {
  readonly version: number;
  readonly archivedAt: Option.Option<unknown>;
}) => `${version}${Option.isSome(archivedAt) ? " archived" : ""}`;

/** What an entity goes through when it is updated, archived and restored from version `from`. */
const worked = (from: number) => [`${from + 1}`, `${from + 2} archived`, `${from + 3}`];

layer(host, { buildPerTest: true })("each command over HTTP", (it) => {
  it.effect("gets, lists, updates, archives and restores each entity", () =>
    Effect.gen(function* () {
      const { http } = yield* clients;
      const { catalogue, pricing } = http;
      const supply = http["supplier-products"];
      yield* signIn(user("ana"));
      const ids = yield* newStock();

      const ofUnit = { params: { id: ids.unitId } };
      const unitStates = Array.map(
        [
          yield* catalogue["unit.update"]({
            ...ofUnit,
            payload: {
              data: {
                type: "units",
                id: ids.unitId,
                attributes: { name: "Reel" },
                meta: { version: 1 },
              },
            },
          }),
          yield* catalogue["unit.archive"]({ ...ofUnit, payload: { meta: { version: 2 } } }),
          yield* catalogue["unit.restore"]({ ...ofUnit, payload: { meta: { version: 3 } } }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(unitStates).toEqual(Array.map(worked(1), Option.some));
      const units = yield* catalogue["unit.list"]({ query: { page: { size: 1 } } });
      const theUnit = yield* catalogue["unit.get"]({ ...ofUnit, query: {} });
      expect(units.data).toEqual([theUnit.data]);

      const ofCategory = { params: { id: ids.categoryId } };
      const categoryStates = Array.map(
        [
          yield* catalogue["category.update"]({
            ...ofCategory,
            payload: {
              data: {
                type: "product-categories",
                id: ids.categoryId,
                attributes: { name: "House" },
                meta: { version: 1 },
              },
            },
          }),
          yield* catalogue["category.archive"]({
            ...ofCategory,
            payload: { meta: { version: 2 } },
          }),
          yield* catalogue["category.restore"]({
            ...ofCategory,
            payload: { meta: { version: 3 } },
          }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(categoryStates).toEqual(Array.map(worked(1), Option.some));
      const categorys = yield* catalogue["category.list"]({ query: { page: { size: 1 } } });
      const theCategory = yield* catalogue["category.get"]({ ...ofCategory, query: {} });
      expect(categorys.data).toEqual([theCategory.data]);

      const ofAttribute = { params: { id: ids.attributeId } };
      const attributeStates = Array.map(
        [
          yield* catalogue["attribute.update"]({
            ...ofAttribute,
            payload: {
              data: {
                type: "product-attributes",
                id: ids.attributeId,
                attributes: { name: "Sizes" },
                meta: { version: 1 },
              },
            },
          }),
          yield* catalogue["attribute.archive"]({
            ...ofAttribute,
            payload: { meta: { version: 2 } },
          }),
          yield* catalogue["attribute.restore"]({
            ...ofAttribute,
            payload: { meta: { version: 3 } },
          }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(attributeStates).toEqual(Array.map(worked(1), Option.some));
      const attributes = yield* catalogue["attribute.list"]({ query: { page: { size: 1 } } });
      const theAttribute = yield* catalogue["attribute.get"]({ ...ofAttribute, query: {} });
      expect(attributes.data).toEqual([theAttribute.data]);

      const ofProduct = { params: { id: ids.productId } };
      const productStates = Array.map(
        [
          yield* catalogue["product.update"]({
            ...ofProduct,
            payload: {
              data: {
                type: "products",
                id: ids.productId,
                attributes: { name: "Cup" },
                meta: { version: 2 },
              },
            },
          }),
          yield* catalogue["product.archive"]({ ...ofProduct, payload: { meta: { version: 3 } } }),
          yield* catalogue["product.restore"]({ ...ofProduct, payload: { meta: { version: 4 } } }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(productStates).toEqual(Array.map(worked(2), Option.some));
      const products = yield* catalogue["product.list"]({ query: { page: { size: 1 } } });
      const theProduct = yield* catalogue["product.get"]({ ...ofProduct, query: {} });
      expect(products.data).toEqual([theProduct.data]);

      const ofSupplierProduct = { params: { id: ids.termsId } };
      const supplierProductStates = Array.map(
        [
          yield* supply["supplier-product.update"]({
            ...ofSupplierProduct,
            payload: {
              data: {
                type: "supplier-products",
                id: ids.termsId,
                attributes: { priority: 3 },
                meta: { version: 1 },
              },
            },
          }),
          yield* supply["supplier-product.archive"]({
            ...ofSupplierProduct,
            payload: { meta: { version: 2 } },
          }),
          yield* supply["supplier-product.restore"]({
            ...ofSupplierProduct,
            payload: { meta: { version: 3 } },
          }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(supplierProductStates).toEqual(Array.map(worked(1), Option.some));
      const supplierProducts = yield* supply["supplier-product.list"]({
        query: { page: { size: 1 } },
      });
      const theSupplierProduct = yield* supply["supplier-product.get"]({
        ...ofSupplierProduct,
        query: {},
      });
      expect(supplierProducts.data).toEqual([theSupplierProduct.data]);

      const ofPriceList = { params: { id: ids.listId } };
      const priceListStates = Array.map(
        [
          yield* pricing["price-list.update"]({
            ...ofPriceList,
            payload: {
              data: {
                type: "price-lists",
                id: ids.listId,
                attributes: { name: "Shop" },
                meta: { version: 1 },
              },
            },
          }),
          yield* pricing["price-list.archive"]({
            ...ofPriceList,
            payload: { meta: { version: 2 } },
          }),
          yield* pricing["price-list.restore"]({
            ...ofPriceList,
            payload: { meta: { version: 3 } },
          }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(priceListStates).toEqual(Array.map(worked(1), Option.some));
      const priceLists = yield* pricing["price-list.list"]({ query: { page: { size: 1 } } });
      const thePriceList = yield* pricing["price-list.get"]({ ...ofPriceList, query: {} });
      expect(priceLists.data).toEqual([thePriceList.data]);

      const ofPriceListItem = { params: { id: ids.itemId } };
      const priceListItemStates = Array.map(
        [
          yield* pricing["price-list-item.update"]({
            ...ofPriceListItem,
            payload: {
              data: {
                type: "price-list-items",
                id: ids.itemId,
                attributes: { breaks: fixed("11") },
                meta: { version: 1 },
              },
            },
          }),
          yield* pricing["price-list-item.archive"]({
            ...ofPriceListItem,
            payload: { meta: { version: 2 } },
          }),
          yield* pricing["price-list-item.restore"]({
            ...ofPriceListItem,
            payload: { meta: { version: 3 } },
          }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(priceListItemStates).toEqual(Array.map(worked(1), Option.some));
      const priceListItems = yield* pricing["price-list-item.list"]({
        query: { page: { size: 1 } },
      });
      const thePriceListItem = yield* pricing["price-list-item.get"]({
        ...ofPriceListItem,
        query: {},
      });
      expect(priceListItems.data).toEqual([thePriceListItem.data]);

      const ofDiscountRule = { params: { id: ids.ruleId } };
      const discountRuleStates = Array.map(
        [
          yield* pricing["discount-rule.update"]({
            ...ofDiscountRule,
            payload: {
              data: {
                type: "discount-rules",
                id: ids.ruleId,
                attributes: { name: "Launch" },
                meta: { version: 1 },
              },
            },
          }),
          yield* pricing["discount-rule.archive"]({
            ...ofDiscountRule,
            payload: { meta: { version: 2 } },
          }),
          yield* pricing["discount-rule.restore"]({
            ...ofDiscountRule,
            payload: { meta: { version: 3 } },
          }),
        ],
        ({ data }) => Option.map(Option.fromUndefinedOr(data.meta), stateOf),
      );
      expect(discountRuleStates).toEqual(Array.map(worked(1), Option.some));
      const discountRules = yield* pricing["discount-rule.list"]({ query: { page: { size: 1 } } });
      const theDiscountRule = yield* pricing["discount-rule.get"]({ ...ofDiscountRule, query: {} });
      expect(discountRules.data).toEqual([theDiscountRule.data]);

      const { data: dropped } = yield* catalogue["product.discontinue"]({
        ...ofProduct,
        payload: { meta: { version: 5 } },
      });
      expect(dropped.attributes.status).toBe("discontinued");
      const theirs = yield* pricing["price-list-item.list"]({
        query: { filter: Filter.eq("priceListId", ids.listId) },
      });
      expect(Array.map(theirs.data, ({ id }) => id)).toEqual([ids.itemId]);
    }).pipe(as("ana")),
  );
});

layer(host, { buildPerTest: true })("each command over RPC", (it) => {
  it.effect("creates, gets, lists, updates, archives and restores each entity", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      const ids = yield* newStock();

      const unitStates = [
        yield* rpc["catalogue.unit.update"]({
          id: ids.unitId,
          input: { name: "Reel" },
          version: 1,
        }),
        yield* rpc["catalogue.unit.archive"]({ id: ids.unitId, version: 2 }),
        yield* rpc["catalogue.unit.restore"]({ id: ids.unitId }),
      ];
      expect(Array.map(unitStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect((yield* rpc["catalogue.unit.list"]({ query: {}, page: { limit: 1 } })).items).toEqual([
        yield* rpc["catalogue.unit.get"]({ id: ids.unitId }),
      ]);

      const categoryStates = [
        yield* rpc["catalogue.category.update"]({
          id: ids.categoryId,
          input: { name: "House" },
          version: 1,
        }),
        yield* rpc["catalogue.category.archive"]({ id: ids.categoryId, version: 2 }),
        yield* rpc["catalogue.category.restore"]({ id: ids.categoryId }),
      ];
      expect(Array.map(categoryStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect(
        (yield* rpc["catalogue.category.list"]({ query: {}, page: { limit: 1 } })).items,
      ).toEqual([yield* rpc["catalogue.category.get"]({ id: ids.categoryId })]);

      const attributeStates = [
        yield* rpc["catalogue.attribute.update"]({
          id: ids.attributeId,
          input: { name: "Sizes" },
          version: 1,
        }),
        yield* rpc["catalogue.attribute.archive"]({ id: ids.attributeId, version: 2 }),
        yield* rpc["catalogue.attribute.restore"]({ id: ids.attributeId }),
      ];
      expect(Array.map(attributeStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect(
        (yield* rpc["catalogue.attribute.list"]({ query: {}, page: { limit: 1 } })).items,
      ).toEqual([yield* rpc["catalogue.attribute.get"]({ id: ids.attributeId })]);

      const productStates = [
        yield* rpc["catalogue.product.update"]({
          id: ids.productId,
          input: { name: "Cup" },
          version: 2,
        }),
        yield* rpc["catalogue.product.archive"]({ id: ids.productId, version: 3 }),
        yield* rpc["catalogue.product.restore"]({ id: ids.productId }),
      ];
      expect(Array.map(productStates, ({ audit }) => stateOf(audit))).toEqual(worked(2));
      expect(
        (yield* rpc["catalogue.product.list"]({ query: {}, page: { limit: 1 } })).items,
      ).toEqual([yield* rpc["catalogue.product.get"]({ id: ids.productId })]);

      const supplierProductStates = [
        yield* rpc["supplier-products.supplier-product.update"]({
          id: ids.termsId,
          input: { priority: 3 },
          version: 1,
        }),
        yield* rpc["supplier-products.supplier-product.archive"]({ id: ids.termsId, version: 2 }),
        yield* rpc["supplier-products.supplier-product.restore"]({ id: ids.termsId }),
      ];
      expect(Array.map(supplierProductStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect(
        (yield* rpc["supplier-products.supplier-product.list"]({ query: {}, page: { limit: 1 } }))
          .items,
      ).toEqual([yield* rpc["supplier-products.supplier-product.get"]({ id: ids.termsId })]);

      const priceListStates = [
        yield* rpc["pricing.price-list.update"]({
          id: ids.listId,
          input: { name: "Shop" },
          version: 1,
        }),
        yield* rpc["pricing.price-list.archive"]({ id: ids.listId, version: 2 }),
        yield* rpc["pricing.price-list.restore"]({ id: ids.listId }),
      ];
      expect(Array.map(priceListStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect(
        (yield* rpc["pricing.price-list.list"]({ query: {}, page: { limit: 1 } })).items,
      ).toEqual([yield* rpc["pricing.price-list.get"]({ id: ids.listId })]);

      const priceListItemStates = [
        yield* rpc["pricing.price-list-item.update"]({
          id: ids.itemId,
          input: { breaks: fixed("11") },
          version: 1,
        }),
        yield* rpc["pricing.price-list-item.archive"]({ id: ids.itemId, version: 2 }),
        yield* rpc["pricing.price-list-item.restore"]({ id: ids.itemId }),
      ];
      expect(Array.map(priceListItemStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect(
        (yield* rpc["pricing.price-list-item.list"]({ query: {}, page: { limit: 1 } })).items,
      ).toEqual([yield* rpc["pricing.price-list-item.get"]({ id: ids.itemId })]);

      const discountRuleStates = [
        yield* rpc["pricing.discount-rule.update"]({
          id: ids.ruleId,
          input: { name: "Launch" },
          version: 1,
        }),
        yield* rpc["pricing.discount-rule.archive"]({ id: ids.ruleId, version: 2 }),
        yield* rpc["pricing.discount-rule.restore"]({ id: ids.ruleId }),
      ];
      expect(Array.map(discountRuleStates, ({ audit }) => stateOf(audit))).toEqual(worked(1));
      expect(
        (yield* rpc["pricing.discount-rule.list"]({ query: {}, page: { limit: 1 } })).items,
      ).toEqual([yield* rpc["pricing.discount-rule.get"]({ id: ids.ruleId })]);

      const dropped = yield* rpc["catalogue.product.discontinue"]({ id: ids.productId });
      expect(dropped.status).toBe("discontinued");
    }).pipe(as("ana")),
  );

  it.effect("creates one of each, and answers what is asked of them", () =>
    Effect.gen(function* () {
      const { rpc } = yield* clients;
      yield* signIn(user("ana"));
      const roll = yield* rpc["catalogue.unit.create"]({
        code: unit("ROLL"),
        name: "Roll",
        category: "count",
        factor: decimal("1"),
        decimals: 0,
      });
      const all = yield* rpc["catalogue.unit.all"]();
      expect(Array.map(all, ({ code }) => code)).toContain(roll.code);
      const half = yield* rpc["catalogue.unit.convert"]({
        quantity: quantity("1500", "GRM"),
        to: unit("KGM"),
      });
      expect(show(half)).toBe("1.5 KGM");

      const { id: categoryId } = yield* rpc["catalogue.category.create"]({ name: "Clothes" });
      const { id: attributeId } = yield* rpc["catalogue.attribute.create"]({
        name: "Size",
        values: [
          { code: "S", name: "Small" },
          { code: "L", name: "Large" },
        ],
      });
      const { id: productId } = yield* rpc["catalogue.product.create"]({
        name: "Tee",
        kind: "stocked",
        baseUnit: unit("EA"),
        skuPrefix: "TEE",
        categoryId,
        axes: [{ attributeId, values: ["S"] }],
      });
      const { variants } = yield* rpc["catalogue.product.generate-variants"]({
        id: productId,
        input: { axes: [{ attributeId, values: ["S", "L"] }] },
        version: 1,
      });
      const { id: variantId } = yield* Effect.fromOption(Array.last(variants));
      yield* rpc["catalogue.product.update-variant"]({
        id: productId,
        variantId,
        input: { barcodes: [{ kind: "gtin", value: "9300675024235" }] },
      });
      yield* rpc["catalogue.product.activate"]({ id: productId });
      const scanned = yield* rpc["catalogue.product.list"]({
        query: {},
        page: {},
        holding: { barcodes: ["9300675024235"] },
      });
      expect(Array.map(scanned.items, ({ id }) => id)).toEqual([productId]);

      const { id: kitId, variants: kits } = yield* rpc["catalogue.product.create"]({
        name: "Pair",
        kind: "kit",
        baseUnit: unit("EA"),
        kit: {
          components: [{ choices: [{ variantId, quantity: quantity("2") }] }],
          pricing: { _tag: "Listed" },
        },
      });
      yield* rpc["catalogue.product.activate"]({ id: kitId });
      const pair = yield* Effect.fromOption(Array.head(kits));
      const lines = yield* rpc["catalogue.product.explode-kit"]({
        variantId: pair.id,
        quantity: quantity("1"),
      });
      expect(Array.map(lines, (line) => [line.variantId, show(line.quantity)])).toEqual([
        [variantId, "2 EA"],
      ]);
      expect(yield* rpc["catalogue.product.kit-availability"]({ variantId: pair.id })).toEqual(
        Option.some(decimal("0")),
      );

      const terms = yield* rpc["supplier-products.supplier-product.create"]({
        supplierId: yield* newSupplier("Ace"),
        variantId,
        unit: unit("EA"),
        prices: [{ price: money("4"), validity: {} }],
      });
      const sellers = yield* rpc["supplier-products.supplier-product.for-variant"]({ variantId });
      expect(Array.map(sellers, ({ id }) => id)).toEqual([terms.id]);
      const offers = yield* rpc["supplier-products.supplier-product.offers"]({
        variantId,
        quantity: quantity("3"),
        currency: AUD,
        on: day("2026-07-15"),
      });
      expect(Array.map(offers, ({ total }) => show(total))).toEqual(["12 AUD"]);

      const { id: priceListId } = yield* rpc["pricing.price-list.create"]({
        name: "Retail",
        currency: AUD,
        isTaxInclusive: false,
      });
      yield* rpc["pricing.price-list-item.create"]({
        priceListId,
        targetKind: "category",
        targetId: categoryId,
        unit: unit("EA"),
        breaks: fixed("10"),
      });
      yield* rpc["pricing.discount-rule.create"]({
        name: "Opening",
        level: "order",
        effect: { _tag: "Amount", amount: money("5") },
        isStackable: true,
      });
      const quote = yield* rpc["pricing.quote"]({
        currency: AUD,
        on: day("2026-07-15"),
        lines: [{ variantId, quantity: quantity("2") }],
      });
      expect(Array.map(quote.lines, ({ total }) => show(total))).toEqual(["15 AUD"]);
    }).pipe(as("ana")),
  );
});
