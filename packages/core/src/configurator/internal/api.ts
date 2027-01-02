/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of the services as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as ConfigurableProduct from "../ConfigurableProduct.js";
import * as ConfigurableProducts from "../ConfigurableProducts.js";
import * as Configuration from "../Configuration.js";
import * as Configurator from "../Configurator.js";

const product = ConfigurableProduct.ConfigurableProduct.fields;
const configuration = Configuration.Configuration.fields;

/** What a list of configurable products may be filtered by. */
export const ListProducts = Api.listRequest({
  filter: { companyId: product.companyId, productId: product.productId },
  range: {},
  sort: ["productId"],
});

/** What a list of configurations may be filtered by. */
export const ListConfigurations = Api.listRequest({
  filter: {
    companyId: configuration.companyId,
    configurableProductId: configuration.configurableProductId,
    productId: configuration.productId,
    variantId: configuration.variantId,
  },
  range: {},
  sort: ["variantId"],
});

/** Runs a call of `ConfigurableProducts` as the caller. */
export const withProducts = <A, E extends BizError.BizError, R>(
  call: (products: ConfigurableProducts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(ConfigurableProducts.ConfigurableProducts.use(call));

/** Runs a list of configurable products. */
export const findProducts = ({ query, page }: typeof ListProducts.Type) =>
  withProducts((products) => products.find(query, page));

/** Runs a call of `Configurator` as the caller. */
export const withConfigurator = <A, E extends BizError.BizError, R>(
  call: (configurator: Configurator.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Configurator.Configurator.use(call));

/** Runs a list of configurations. */
export const findConfigurations = ({ query, page }: typeof ListConfigurations.Type) =>
  withConfigurator((configurator) => configurator.find(query, page));
