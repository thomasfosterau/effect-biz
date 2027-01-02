/**
 * The configurator, which a provider implements: says whether some choices
 * about a product may be made and what they cost, and makes them a variant
 * that is sold, stocked and made like any other.
 *
 * See {@link Configurator} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as Pricing from "../catalogue/Pricing.js";
import type { CallContext, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Choice from "./Choice.js";
import * as Configuration from "./Configuration.js";

const verbs = ["check", "configure", "read", "list"] as const;

/** What a caller may do with configurations. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Configuration::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"configuration", Verb> = Authorization.catalogue({
  resource: "configuration",
  entityType: Configuration.ENTITY,
  verbs,
});

/** What a question about some choices may fail with. */
export type CheckError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.BusinessRuleViolation;

/** What configuring a product may fail with. */
export type ConfigureError =
  | CheckError
  | BizError.AlreadyExists
  | BizError.ConcurrencyConflict
  | BizError.InvalidTransition;

/** The configurator's methods. A product that the current company does not configure is `NotFound`. */
export interface Service extends Pick<
  Crud<Configuration.Configuration, Configuration.ConfigurationId>,
  "get" | "find"
> {
  /**
   * What is wrong with some choices, and what else may be chosen with them.
   * It stores nothing, and choices that may not be made are an answer, not a
   * failure. With `pricing` it says what they cost, and asks for
   * `pricing:quote` too.
   */
  readonly check: (
    input: Configuration.Input,
  ) => Effect.Effect<Choice.Checked, CheckError, CallContext | Tenancy.CompanyContext>;
  /**
   * Makes some choices a variant of the product, with its bill of materials
   * and its routing in effect. The same choices always give the same one; a
   * bill or a routing that the product's model no longer comes to has its
   * next revision take over.
   *
   * Choices that may not be made are a `ValidationError`, each at its group
   * and its option. With `pricing` it asks for `pricing:quote` too.
   */
  readonly configure: (
    input: Configuration.Input,
  ) => Effect.Effect<
    Configuration.Configured,
    ConfigureError,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link Configurator} service.
 *
 * @example
 * ```ts
 * import * as Configurator from "@thomasfosterau/effect-biz/configurator/Configurator";
 *
 * console.log(Configurator.actions.action("configure")); // "configuration:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Configurator extends Context.Service<Configurator, Service>()(
  "@effect-biz/configurator/Configurator/Configurator",
) {}

/** What a provider writes of {@link Configurator}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizePricing = authorizing(authorizer, Pricing.actions);
    const allowed = Effect.fnUntraced(function* (
      verb: "check" | "configure",
      raw: Configuration.Input,
    ) {
      const input = yield* validated(Configuration.Input, raw);
      yield* authorize(verb, "*");
      if (input.pricing !== undefined) yield* authorizePricing("quote", "*");

      return input;
    });
    return {
      check: Effect.fn("Configurator.check")(function* (raw) {
        return yield* provider.check(yield* allowed("check", raw));
      }),
      configure: Effect.fn("Configurator.configure")(function* (raw) {
        return yield* provider.configure(yield* allowed("configure", raw));
      }),
      get: Effect.fn("Configurator.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Configurator.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
