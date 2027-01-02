/**
 * A catalogue that is kept in the host's database: Postgres, SQLite or
 * Cloudflare D1. It provides the services of
 * `@thomasfosterau/effect-biz/catalogue`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import { catalogueLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import { attributes } from "./internal/attributes.js";
import { categories } from "./internal/categories.js";
import { discountRules } from "./internal/discountRules.js";
import { kits } from "./internal/kits.js";
import { priceListItems } from "./internal/priceListItems.js";
import { priceLists } from "./internal/priceLists.js";
import { pricing } from "./internal/pricing.js";
import { products } from "./internal/products.js";
import { CatalogueStores, type WithoutCatalogue } from "./internal/stores.js";
import { supplierProducts } from "./internal/supplierProducts.js";
import * as Internal from "./internal/tables.js";
import { units } from "./internal/units.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Attributes from "@thomasfosterau/effect-biz/catalogue/Attributes";
import * as Categories from "@thomasfosterau/effect-biz/catalogue/Categories";
import * as DiscountRules from "@thomasfosterau/effect-biz/catalogue/DiscountRules";
import type * as InventoryUsage from "@thomasfosterau/effect-biz/catalogue/InventoryUsage";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as ProductCosts from "@thomasfosterau/effect-biz/catalogue/ProductCosts";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Migrator from "../sql/Migrator.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The services of the catalogue. */
export type Services =
  | Attributes.Attributes
  | Categories.Categories
  | DiscountRules.DiscountRules
  | Kits.Kits
  | PriceListItems.PriceListItems
  | PriceLists.PriceLists
  | Pricing.Pricing
  | Products.Products
  | SupplierProducts.SupplierProducts
  | Units.Units;

/** The database, and what the catalogue asks the host for. */
export type Dependencies =
  | WithoutCatalogue<never>
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Extension.ExtensionRegistry
  | Id.IdGenerator
  | InventoryUsage.InventoryUsage
  | ProductCosts.ProductCosts
  | Parties.Parties
  | Profiles.Profiles;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = catalogueLookUp;

/** The tables of the catalogue, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The services of the catalogue, over the tables of {@link module}, for a
 * business that prices with these settings.
 *
 * It asks inventory whether there is stock, and what products cost:
 * `InventoryUsage.layerNone` and `ProductCosts.layerNone` for a host that
 * keeps neither. `find` filters and sorts by the fields named here, and takes
 * every condition of `Products.FindQuery`; any other field is a
 * `ValidationError`:
 *
 * - units: code, name and category; categories and attributes: name;
 * - products: name, kind, status, and whether they are sold, bought or made;
 * - suppliers' terms: supplier, product, variant, preference and priority;
 * - price lists: company, name, currency, tax and priority;
 * - price list items: list, what they price, and unit;
 * - discount rules: company, name, level, stacking and priority.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the catalogue.
 * export const migrate = Migrator.run([Foundation.module, Catalogue.module]);
 *
 * const layer = Catalogue.layer({ rounding: "half-from-zero" });
 * console.log(Catalogue.module.name, Layer.isLayer(layer), Effect.isEffect(migrate));
 * // "catalogue" true true
 * ```
 */
export const layer = (settings: Pricing.Settings): Layer.Layer<Services, never, Dependencies> =>
  Layer.mergeAll(
    Layer.effect(Attributes.Attributes, Effect.flatMap(attributes, Attributes.make)),
    Layer.effect(Categories.Categories, Effect.flatMap(categories, Categories.make)),
    Layer.effect(DiscountRules.DiscountRules, Effect.flatMap(discountRules, DiscountRules.make)),
    Layer.effect(Kits.Kits, Effect.flatMap(kits, Kits.make)),
    Layer.effect(
      PriceListItems.PriceListItems,
      Effect.flatMap(priceListItems, PriceListItems.make),
    ),
    Layer.effect(PriceLists.PriceLists, Effect.flatMap(priceLists, PriceLists.make)),
    Layer.effect(Pricing.Pricing, Effect.flatMap(pricing(settings), Pricing.make)),
    Layer.effect(Products.Products, Effect.flatMap(products, Products.make)),
    Layer.effect(
      SupplierProducts.SupplierProducts,
      Effect.flatMap(supplierProducts, SupplierProducts.make),
    ),
    Layer.effect(Units.Units, Effect.flatMap(units, Units.make)),
  ).pipe(Layer.provide(CatalogueStores.layer));
