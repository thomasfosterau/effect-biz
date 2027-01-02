/** The catalogue as another module reads it: through its services, as its system principal. */

import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import type * as SupplierProduct from "@thomasfosterau/effect-biz/catalogue/SupplierProduct";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import type * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Effect from "effect/Effect";
import { asSystem } from "../../internal/asSystem.js";
import type { LookUp } from "../../LookUp.js";

/** Reads products. */
export const productsAs = ({ name }: LookUp) =>
  Effect.map(Effect.service(Products.Products), (products) => {
    const as = asSystem(name, "Products");

    return {
      get: (id: Product.ProductId) => as(products.get(id)),
      find: (query: Product.ProductQuery, request?: Page.Request) =>
        as(products.find(query, request)),
    };
  });

/** Reads the tenant's own units. */
export const unitsAs = ({ name }: LookUp) =>
  Effect.map(Effect.service(Units.Units), (units) => ({
    find: (query: Query.Query<Unit.Unit>, request?: Page.Request) =>
      asSystem(name, "Units")(units.find(query, request)),
  }));

/** Reads what suppliers sell, and on which terms, and changes the terms. */
export const termsAs = ({ name }: LookUp) =>
  Effect.map(Effect.service(SupplierProducts.SupplierProducts), (terms) => {
    const as = asSystem(name, "SupplierProducts");

    return {
      get: (id: SupplierProduct.SupplierProductId) => as(terms.get(id)),
      find: (query: Query.Query<SupplierProduct.SupplierProduct>, request?: Page.Request) =>
        as(terms.find(query, request)),
      update: (
        id: SupplierProduct.SupplierProductId,
        input: SupplierProduct.UpdateInput,
        version: number,
      ) => as(terms.update(id, input, version)),
    };
  });
