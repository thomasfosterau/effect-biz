/**
 * The tax settings service, which a provider implements: how the current
 * company rounds tax, and which code a line gets that names none.
 *
 * See {@link TaxSettings} for an example.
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

/** What a caller may do with a company's tax settings. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `TaxSettings::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"tax-settings", Verb> = Authorization.catalogue({
  resource: "tax-settings",
  entityType: Settings.ENTITY,
  verbs,
});

/** The tax settings service's methods. */
export interface Service {
  /** The current company's settings; `None` for one that has set nothing, which has `Settings.unset`. */
  readonly get: Effect.Effect<
    Option.Option<Settings.Settings>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets how the current company works out tax; what is left out stays. A
   * rule gives a code of the company's for its use (`tax.unknown-code`), and
   * no two are for the same lines (`tax.duplicate-rule`).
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
 * The {@link TaxSettings} service.
 *
 * @example
 * ```ts
 * import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
 *
 * console.log(TaxSettings.actions.action("configure")); // "tax-settings:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TaxSettings extends Context.Service<TaxSettings, Service>()(
  "@effect-biz/tax/TaxSettings/TaxSettings",
) {}

/** What a provider writes of {@link TaxSettings}: it holds rules to `Settings.checkRules`. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("TaxSettings.get"),
      ),
      configure: Effect.fn("TaxSettings.configure")(function* (raw) {
        const input = yield* validated(Settings.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input);
      }),
    };
  });
