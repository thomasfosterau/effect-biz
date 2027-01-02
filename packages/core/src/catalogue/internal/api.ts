/**
 * Each call of a service as the caller, which the HTTP and RPC handlers share.
 *
 * @internal
 */

import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import type * as Effect from "effect/Effect";
import * as Attributes from "../Attributes.js";
import * as Categories from "../Categories.js";
import * as DiscountRules from "../DiscountRules.js";
import * as Kits from "../Kits.js";
import * as PriceListItems from "../PriceListItems.js";
import * as PriceLists from "../PriceLists.js";
import * as Pricing from "../Pricing.js";
import * as Products from "../Products.js";
import * as SupplierProducts from "../SupplierProducts.js";
import * as Units from "../Units.js";
import type * as Requests from "./requests.js";

/** Runs a call of `Units` as the caller. */
export const withUnits = <A, E extends BizError.BizError, R>(
  call: (units: Units.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Units.Units.use(call));

/** Runs a call of `Categories` as the caller. */
export const withCategories = <A, E extends BizError.BizError, R>(
  call: (categories: Categories.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Categories.Categories.use(call));

/** Runs a call of `Attributes` as the caller. */
export const withAttributes = <A, E extends BizError.BizError, R>(
  call: (attributes: Attributes.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Attributes.Attributes.use(call));

/** Runs a call of `Products` as the caller. */
export const withProducts = <A, E extends BizError.BizError, R>(
  call: (products: Products.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Products.Products.use(call));

/** Runs a call of `SupplierProducts` as the caller. */
export const withSupplierProducts = <A, E extends BizError.BizError, R>(
  call: (supplierProducts: SupplierProducts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(SupplierProducts.SupplierProducts.use(call));

/** Runs a call of `PriceLists` as the caller. */
export const withPriceLists = <A, E extends BizError.BizError, R>(
  call: (priceLists: PriceLists.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PriceLists.PriceLists.use(call));

/** Runs a call of `PriceListItems` as the caller. */
export const withPriceListItems = <A, E extends BizError.BizError, R>(
  call: (priceListItems: PriceListItems.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(PriceListItems.PriceListItems.use(call));

/** Runs a call of `DiscountRules` as the caller. */
export const withDiscountRules = <A, E extends BizError.BizError, R>(
  call: (discountRules: DiscountRules.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(DiscountRules.DiscountRules.use(call));

/** Runs a call of `Kits` as the caller. */
export const withKits = <A, E extends BizError.BizError, R>(
  call: (kits: Kits.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Kits.Kits.use(call));

/** Runs a call of `Pricing` as the caller. */
export const withPricing = <A, E extends BizError.BizError, R>(
  call: (pricing: Pricing.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Pricing.Pricing.use(call));

/** Runs a list of products. */
export const findProducts = ({ query, page, holding }: Requests.SearchProducts) =>
  withProducts((products) => products.find({ ...query, ...holding }, page));
