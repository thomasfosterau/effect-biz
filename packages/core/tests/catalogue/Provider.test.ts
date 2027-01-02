import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as Attributes from "../../src/catalogue/Attributes.ts";
import * as Categories from "../../src/catalogue/Categories.ts";
import * as DiscountRules from "../../src/catalogue/DiscountRules.ts";
import * as Kits from "../../src/catalogue/Kits.ts";
import * as PriceListItems from "../../src/catalogue/PriceListItems.ts";
import * as PriceLists from "../../src/catalogue/PriceLists.ts";
import * as Pricing from "../../src/catalogue/Pricing.ts";
import * as Products from "../../src/catalogue/Products.ts";
import * as SupplierProducts from "../../src/catalogue/SupplierProducts.ts";
import * as Units from "../../src/catalogue/Units.ts";
import { callEverything, implementationOf, StandIn } from "../provider.fixtures.ts";
import { clients, HostApi, hostOver, rpcs, signIn, user } from "./Api.fixtures.ts";
import { as } from "./fixtures.ts";

const catalogues = [
  Attributes.actions,
  Categories.actions,
  DiscountRules.actions,
  PriceListItems.actions,
  PriceLists.actions,
  Pricing.actions,
  Products.actions,
  SupplierProducts.actions,
  Units.actions,
];

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({ principals: ["User"], catalogues }),
  }),
);

const services = Layer.mergeAll(
  Layer.effect(
    Attributes.Attributes,
    Effect.flatMap(implementationOf<Attributes.Implementation>("Attributes"), Attributes.make),
  ),
  Layer.effect(
    Categories.Categories,
    Effect.flatMap(implementationOf<Categories.Implementation>("Categories"), Categories.make),
  ),
  Layer.effect(
    DiscountRules.DiscountRules,
    Effect.flatMap(
      implementationOf<DiscountRules.Implementation>("DiscountRules"),
      DiscountRules.make,
    ),
  ),
  Layer.effect(Kits.Kits, Effect.flatMap(implementationOf<Kits.Implementation>("Kits"), Kits.make)),
  Layer.effect(
    PriceListItems.PriceListItems,
    Effect.flatMap(
      implementationOf<PriceListItems.Implementation>("PriceListItems"),
      PriceListItems.make,
    ),
  ),
  Layer.effect(
    PriceLists.PriceLists,
    Effect.flatMap(implementationOf<PriceLists.Implementation>("PriceLists"), PriceLists.make),
  ),
  Layer.effect(
    Pricing.Pricing,
    Effect.flatMap(implementationOf<Pricing.Implementation>("Pricing"), Pricing.make),
  ),
  Layer.effect(
    Products.Products,
    Effect.flatMap(implementationOf<Products.Implementation>("Products"), Products.make),
  ),
  Layer.effect(
    SupplierProducts.SupplierProducts,
    Effect.flatMap(
      implementationOf<SupplierProducts.Implementation>("SupplierProducts"),
      SupplierProducts.make,
    ),
  ),
  Layer.effect(
    Units.Units,
    Effect.flatMap(implementationOf<Units.Implementation>("Units", ["all"]), Units.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(hostOver(services), { buildPerTest: true })("the catalogue over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn(user("ana"));
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "catalogue.attribute.archive": "Attributes.archive",
          "catalogue.attribute.create": "Attributes.create",
          "catalogue.attribute.get": "Attributes.get",
          "catalogue.attribute.list": "Attributes.find",
          "catalogue.attribute.restore": "Attributes.restore",
          "catalogue.attribute.update": "Attributes.update",
          "catalogue.category.archive": "Categories.archive",
          "catalogue.category.create": "Categories.create",
          "catalogue.category.get": "Categories.get",
          "catalogue.category.list": "Categories.find",
          "catalogue.category.restore": "Categories.restore",
          "catalogue.category.update": "Categories.update",
          "catalogue.product.activate": "Products.activate",
          "catalogue.product.add-configured": "Products.addConfigured",
          "catalogue.product.archive": "Products.archive",
          "catalogue.product.create": "Products.create",
          "catalogue.product.discontinue": "Products.discontinue",
          "catalogue.product.explode-kit": "Kits.explode",
          "catalogue.product.generate-variants": "Products.generateVariants",
          "catalogue.product.get": "Products.get",
          "catalogue.product.kit-availability": "Kits.available",
          "catalogue.product.list": "Products.find",
          "catalogue.product.restore": "Products.restore",
          "catalogue.product.update": "Products.update",
          "catalogue.product.update-variant": "Products.updateVariant",
          "catalogue.unit.all": "Units.all",
          "catalogue.unit.archive": "Units.archive",
          "catalogue.unit.convert": "Units.convert",
          "catalogue.unit.create": "Units.create",
          "catalogue.unit.get": "Units.get",
          "catalogue.unit.list": "Units.find",
          "catalogue.unit.restore": "Units.restore",
          "catalogue.unit.update": "Units.update",
          "pricing.discount-rule.archive": "DiscountRules.archive",
          "pricing.discount-rule.create": "DiscountRules.create",
          "pricing.discount-rule.get": "DiscountRules.get",
          "pricing.discount-rule.list": "DiscountRules.find",
          "pricing.discount-rule.restore": "DiscountRules.restore",
          "pricing.discount-rule.update": "DiscountRules.update",
          "pricing.price-list-item.archive": "PriceListItems.archive",
          "pricing.price-list-item.create": "PriceListItems.create",
          "pricing.price-list-item.get": "PriceListItems.get",
          "pricing.price-list-item.list": "PriceListItems.find",
          "pricing.price-list-item.restore": "PriceListItems.restore",
          "pricing.price-list-item.update": "PriceListItems.update",
          "pricing.price-list.archive": "PriceLists.archive",
          "pricing.price-list.create": "PriceLists.create",
          "pricing.price-list.get": "PriceLists.get",
          "pricing.price-list.list": "PriceLists.find",
          "pricing.price-list.restore": "PriceLists.restore",
          "pricing.price-list.update": "PriceLists.update",
          "pricing.quote": "Pricing.quote",
          "supplier-products.supplier-product.archive": "SupplierProducts.archive",
          "supplier-products.supplier-product.create": "SupplierProducts.create",
          "supplier-products.supplier-product.for-variant": "SupplierProducts.forVariant",
          "supplier-products.supplier-product.get": "SupplierProducts.get",
          "supplier-products.supplier-product.list": "SupplierProducts.find",
          "supplier-products.supplier-product.offers": "SupplierProducts.offers",
          "supplier-products.supplier-product.restore": "SupplierProducts.restore",
          "supplier-products.supplier-product.update": "SupplierProducts.update",
        }
      `);
      const others = Record.filter(http, (outcome, name) => outcome !== rpc[name]);
      expect(Record.map(others, (outcome) => outcome.split("\n")[0])).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn(user("lee"));
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );
});
