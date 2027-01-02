/**
 * The service of what a company asks of dimensions, which a provider
 * implements: whose defaults come first, what is required, and what goes together.
 *
 * See {@link DimensionSettings} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";

const verbs = ["read", "configure"] as const;

/** What a caller may do with what a company asks of dimensions. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `DimensionSettings::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"dimension-settings", Verb> = Authorization.catalogue(
  {
    resource: "dimension-settings",
    entityType: Settings.ENTITY,
    verbs,
  },
);

/** The methods of the service. */
export interface Service {
  /** The current company's settings; `None` for one that has set nothing, which has `Settings.unset`. */
  readonly get: Effect.Effect<
    Option.Option<Settings.Settings>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets what the current company asks of dimensions; what is left out stays.
   * It names the tenant's own dimensions (`dimensions.unknown-dimension`) and
   * each one's own values (`dimensions.unknown-value`).
   */
  readonly configure: (
    input: Settings.ConfigureInput,
  ) => Effect.Effect<
    Settings.Settings,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link DimensionSettings} service.
 *
 * @example
 * ```ts
 * import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
 *
 * console.log(DimensionSettings.actions.action("configure")); // "dimension-settings:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class DimensionSettings extends Context.Service<DimensionSettings, Service>()(
  "@effect-biz/dimensions/DimensionSettings/DimensionSettings",
) {}

/** What a provider writes of {@link DimensionSettings}: it holds settings to `Settings.check`. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("DimensionSettings.get"),
      ),
      configure: Effect.fn("DimensionSettings.configure")(function* (raw) {
        const input = yield* validated(Settings.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input);
      }),
    };
  });
