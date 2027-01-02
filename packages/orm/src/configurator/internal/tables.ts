/** The tables of the configurator, declared once. */

import * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import * as Configuration from "@thomasfosterau/effect-biz/configurator/Configuration";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Migrations from "../../Migrations.js";
import * as Tables from "../../Tables.js";

const model = ConfigurableProduct.ConfigurableProduct.fields;
const made = Configuration.Configuration.fields;

/** The tables as they are now, for the repositories. */
export const tables = Tables.make((declare) => {
  const configurableProducts = declare.entity(
    "configurable_products",
    ConfigurableProduct.ConfigurableProductId,
    {
      companyId: declare.id(Tenancy.CompanyId),
      productId: declare.id(Product.ProductId),
      groups: declare.json(model.groups),
      rules: declare.json(model.rules),
      effects: declare.json(model.effects),
      operations: declare.json(model.operations),
      skuPrefix: declare.text(ConfigurableProduct.SkuPrefix).nullable(),
    },
  );
  const configurations = declare.entity("configurations", Configuration.ConfigurationId, {
    companyId: declare.id(Tenancy.CompanyId),
    configurableProductId: declare.id(ConfigurableProduct.ConfigurableProductId),
    productId: declare.id(Product.ProductId),
    variantId: declare.id(Product.VariantId),
    choices: declare.json(made.choices),
    hash: declare.text(Configuration.Hash),
    description: declare.text(made.description),
    billOfMaterialsId: declare.id(BillOfMaterials.BillOfMaterialsId).nullable(),
    routingId: declare.id(Routing.RoutingId).nullable(),
    recipeHash: declare.text(Configuration.Hash).nullable(),
  });
  return {
    configurableProducts,
    configurations,
    indexes: [
      ...declare.findIndexes(configurableProducts, {}),
      declare.index(
        configurableProducts,
        "product_key",
        [
          configurableProducts.tenantId,
          configurableProducts.companyId,
          configurableProducts.productId,
        ],
        { unique: true },
      ),
      ...declare.findIndexes(configurations, {}),
      declare.index(
        configurations,
        "hash_key",
        [configurations.tenantId, configurations.configurableProductId, configurations.hash],
        { unique: true },
      ),
      declare.index(
        configurations,
        "variant_key",
        [configurations.tenantId, configurations.variantId],
        { unique: true },
      ),
    ],
  };
});

/** The migrations that make them. */
export const module = Migrations.make({
  name: "configurator",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_configurator",
      declared: Effect.map(tables, ({ configurableProducts, configurations, indexes }) => [
        configurableProducts,
        configurations,
        ...indexes,
      ]),
    },
  ],
});
