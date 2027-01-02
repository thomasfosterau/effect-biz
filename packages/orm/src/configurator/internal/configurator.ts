/** What `Configurator` does, over the store: a variant for some choices, and how it is made. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Choice from "@thomasfosterau/effect-biz/configurator/Choice";
import * as ConfigurableProduct from "@thomasfosterau/effect-biz/configurator/ConfigurableProduct";
import * as Configuration from "@thomasfosterau/effect-biz/configurator/Configuration";
import * as ConfigurationEvent from "@thomasfosterau/effect-biz/configurator/ConfigurationEvent";
import type * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
import { Engine } from "@thomasfosterau/effect-biz/configurator/ProviderInternal";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as BillOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillOfMaterials";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import {
  documents,
  happened,
  lifecycleTools,
  patched,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { others } from "./others.js";
import { ConfiguratorStores } from "./stores.js";

/** How much of its hash a SKU has: enough that two of one product never meet in practice, and the catalogue refuses them if they do. */
const skuDigits = 10;

const encodeRecipe = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      components: BillOfMaterials.Components,
      operations: Routing.Operations,
    }),
  ),
);

/** Choices that may not be made, each problem at the group and the option it is about. */
const refused = (problems: Array.NonEmptyReadonlyArray<Choice.Problem>) =>
  new BizError.ValidationError({
    issues: Array.map(
      problems,
      ({ group, option, reason }) =>
        new BizError.Issue({
          path: ["choices", ...Option.toArray(group), ...Option.toArray(option)],
          message: reason,
        }),
    ),
  });

/** What `Configurator` calls. */
export const configurator = Effect.fnUntraced(function* () {
  const stores = yield* ConfiguratorStores;
  const { products, quote, bills, routings } = yield* others();
  const companies = yield* Company.CompanyRepository;
  const digest = yield* Digest.Digest;
  const { unitOfWork, recorder, ids } = yield* lifecycleTools;
  const { configurations } = stores;
  const store = documents(Configuration.ENTITY, configurations, recorder);

  const hashOf = (text: string) => digest.digestHex(Digest.sha256, new TextEncoder().encode(text));

  /** How the current company configures a product. */
  const modelOf = Effect.fnUntraced(function* (productId: Product.ProductId) {
    const companyId = yield* Tenancy.currentCompany;
    const { items } = yield* stores.products.find({ eq: { companyId, productId } }, { limit: 1 });
    return yield* Effect.fromOption(
      Array.head(items),
      () => new BizError.NotFound({ entity: ConfigurableProduct.ENTITY, id: productId }),
    );
  });

  const configuredAs = (model: ConfigurableProduct.ConfigurableProduct, hash: string) =>
    Effect.map(
      configurations.find({ eq: { configurableProductId: model.id, hash } }, { limit: 1 }),
      ({ items }) => Array.head(items),
    );

  /** What a variant of a product, or one that it has no variant for yet, costs. */
  const priced = Effect.fnUntraced(function* (
    { on, quantity, ...pricing }: Configuration.PricingInput,
    product: Product.Product,
    line: Pick<Parameters<typeof quote>[0]["lines"][0], "variantId" | "additions">,
  ) {
    const company = yield* companies.get(yield* Tenancy.currentCompany);
    return yield* quote({
      ...pricing,
      on: on ?? (yield* todayAt(company)),
      lines: [
        {
          ...line,
          quantity:
            quantity ?? new Quantity.Quantity({ amount: Decimal.one, unit: product.baseUnit }),
        },
      ],
    });
  });

  /** The configuration of some choices: the one there is, or a new one with a variant of its own. */
  const configurationOf = (
    model: ConfigurableProduct.ConfigurableProduct,
    { choices, description }: Engine.Resolved,
    hash: string,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const found = yield* configuredAs(model, hash);
        if (Option.isSome(found)) return found.value;
        const { variants } = yield* products.addConfigured(model.productId, {
          configuration: description,
          ...(Option.isSome(model.skuPrefix) && {
            sku: `${model.skuPrefix.value}-${hash.slice(0, skuDigits).toUpperCase()}`,
          }),
        });
        const next = new Configuration.Configuration({
          id: yield* Effect.provideService(
            Id.generate(Configuration.ConfigurationId),
            Id.IdGenerator,
            ids,
          ),
          companyId: model.companyId,
          configurableProductId: model.id,
          productId: model.productId,
          variantId: Array.lastNonEmpty(variants).id,
          choices,
          hash,
          description,
          billOfMaterialsId: Option.none(),
          routingId: Option.none(),
          recipeHash: Option.none(),
          audit: yield* Audit.created,
        });
        return yield* store.insert({
          next,
          events: [happened(ConfigurationEvent.Created, ConfigurationEvent.payloadOf(next))],
        });
      }),
    );

  /** The configuration once its bill and its routing are of a recipe, which they may be already. */
  const specified = (
    { id }: Configuration.Configuration,
    { baseUnit }: Product.Product,
    { components, operations }: Engine.Recipe,
    recipeHash: string,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* configurations.get(id);
        if (Option.contains(current.recipeHash, recipeHash)) return current;
        const made = {
          variantId: current.variantId,
          quantity: new Quantity.Quantity({ amount: Decimal.one, unit: baseUnit }),
          activate: {},
        };
        const bill = Array.isReadonlyArrayNonEmpty(components)
          ? Option.some(yield* bills.create({ ...made, components }))
          : Option.none();
        const routing = Array.isReadonlyArrayNonEmpty(operations)
          ? Option.some(yield* routings.create({ ...made, operations }))
          : Option.none();
        // What is made from nothing now is not made by what it was before.
        if (Option.isNone(bill) && Option.isSome(current.billOfMaterialsId)) {
          yield* bills.retire(current.billOfMaterialsId.value);
        }
        if (Option.isNone(routing) && Option.isSome(current.routingId)) {
          yield* routings.retire(current.routingId.value);
        }
        const next = new Configuration.Configuration(
          patched(current, {
            billOfMaterialsId: Option.map(bill, (each) => each.id),
            routingId: Option.map(routing, (each) => each.id),
            recipeHash: Option.some(recipeHash),
          }),
        );
        return yield* store.save(current, {
          next,
          events: [happened(ConfigurationEvent.Specified, ConfigurationEvent.payloadOf(next))],
        });
      }),
    );

  const implementation: Configurator.Implementation = {
    get: (id) => configurations.get(id),
    find: (query, request) => configurations.find(query, request),
    check: Effect.fnUntraced(function* ({ productId, choices, pricing }) {
      const model = yield* modelOf(productId);
      const { settled, ...resolved } = Engine.resolve(model, choices);
      const recipe = Engine.recipeOf(model, { settled });
      const problems = [
        ...resolved.problems,
        ...Result.match(recipe, { onSuccess: () => [], onFailure: (wrong) => wrong }),
      ];
      const checked = { ...resolved, problems, quote: Option.none() };
      if (pricing === undefined || Array.isReadonlyArrayNonEmpty(problems)) return checked;
      if (Result.isFailure(recipe)) return checked;
      const product = yield* products.get(productId);
      const found = yield* configuredAs(model, yield* hashOf(Engine.keyOf(model.id, { settled })));

      return {
        ...checked,
        quote: Option.some(
          yield* priced(
            pricing,
            product,
            Option.match(found, {
              onNone: () => ({
                variantId: product.variants[0].id,
                additions: recipe.success.additions,
              }),
              onSome: ({ variantId }) => ({ variantId }),
            }),
          ),
        ),
      };
    }),
    configure: Effect.fnUntraced(function* ({ productId, choices, pricing }) {
      const model = yield* modelOf(productId);
      const resolved = Engine.resolve(model, choices);
      if (Array.isReadonlyArrayNonEmpty(resolved.problems)) {
        return yield* refused(resolved.problems);
      }
      const recipe = yield* Effect.fromResult(
        Result.mapError(Engine.recipeOf(model, resolved), refused),
      );
      const product = yield* products.get(productId);
      const configuration = yield* specified(
        yield* configurationOf(model, resolved, yield* hashOf(Engine.keyOf(model.id, resolved))),
        product,
        recipe,
        yield* hashOf(encodeRecipe(recipe)),
      );

      return {
        configuration,
        billOfMaterials: yield* Effect.transposeOption(
          Option.map(configuration.billOfMaterialsId, bills.get),
        ),
        routing: yield* Effect.transposeOption(Option.map(configuration.routingId, routings.get)),
        quote: yield* Effect.transposeOption(
          Option.map(Option.fromUndefinedOr(pricing), (input) =>
            priced(input, product, { variantId: configuration.variantId }),
          ),
        ),
      };
    }),
  };

  return implementation;
});
