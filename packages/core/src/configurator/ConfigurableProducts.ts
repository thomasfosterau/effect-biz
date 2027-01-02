/**
 * The configurable product service, which a provider implements.
 *
 * See {@link ConfigurableProducts} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as BizError from "../BizError.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as ConfigurableProduct from "./ConfigurableProduct.js";

/** What a caller may do with configurable products. */
export type { Verb };

/** The actions this service authorises, on `ConfigurableProduct::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"configurable-product", Verb> =
  Authorization.catalogue({
    resource: "configurable-product",
    entityType: ConfigurableProduct.ENTITY,
    verbs,
  });

/** What a command on a configurable product fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

/**
 * The configurable product service's methods. What a command leaves is
 * checked, and every fault of it is named at once, as `ConfigurableProduct.check`
 * does. It is also refused for:
 *
 * - a kit (`configurator.kit`);
 * - components or work of a product that the business does not make (`configurator.not-manufacturable`);
 * - a component in a unit that nothing converts to its own (`catalogue.undefined-conversion`);
 * - work at a centre that is another company's, or archived (`configurator.work-centre`).
 */
export interface Service extends Crud<
  ConfigurableProduct.ConfigurableProduct,
  ConfigurableProduct.ConfigurableProductId
> {
  /** Says how the current company configures a product. One that it does already, archived or not, is `AlreadyExists`. */
  readonly create: (
    input: ConfigurableProduct.CreateInput,
  ) => Effect.Effect<
    ConfigurableProduct.ConfigurableProduct,
    ChangeError | BizError.AlreadyExists,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Changes how a product is configured. Configurations that were made stay,
   * and cost what the changed one says; each is made by it once it is
   * configured again.
   */
  readonly update: (
    id: ConfigurableProduct.ConfigurableProductId,
    input: ConfigurableProduct.UpdateInput,
    version?: number,
  ) => Effect.Effect<ConfigurableProduct.ConfigurableProduct, ChangeError, CallContext>;
}

/**
 * The {@link ConfigurableProducts} service.
 *
 * @example
 * ```ts
 * import * as ConfigurableProducts from "@thomasfosterau/effect-biz/configurator/ConfigurableProducts";
 *
 * console.log(ConfigurableProducts.actions.action("create")); // "configurable-product:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ConfigurableProducts extends Context.Service<ConfigurableProducts, Service>()(
  "@effect-biz/configurator/ConfigurableProducts/ConfigurableProducts",
) {}

/** What a provider writes of {@link ConfigurableProducts}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("ConfigurableProducts.create")(function* (raw) {
        const input = yield* validated(ConfigurableProduct.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("ConfigurableProducts.update")(function* (id, raw, version) {
        const input = yield* validated(ConfigurableProduct.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("ConfigurableProducts.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("ConfigurableProducts.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("ConfigurableProducts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("ConfigurableProducts.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
