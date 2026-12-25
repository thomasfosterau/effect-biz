/**
 * The settings service: how a company keeps its stock.
 *
 * A company that has set nothing refuses to let more leave than there is and
 * to ship expired stock, and cannot post what changes the worth of its stock
 * until it has chosen how to value it.
 *
 * See {@link InventorySettings} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import * as Settings from "./Settings.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const actionVerbs = ["read", "configure"] as const;

/** What a caller may do with settings. */
export type Verb = (typeof actionVerbs)[number];

/** The actions this service authorises, on `InventorySettings::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"inventory-settings", Verb> = Authorization.catalogue(
  { resource: "inventory-settings", entityType: Settings.ENTITY, verbs: actionVerbs },
);

/** The settings service's shape. */
export interface Service {
  /** The current company's settings; `None` for one that has set nothing. */
  readonly get: Effect.Effect<
    Option.Option<Settings.Settings>,
    BizError.Forbidden | BizError.Unavailable,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets how the current company keeps its stock; what is left out stays. How
   * it values stock is chosen once: when there is stock that was valued,
   * another method is `inventory.valuation-in-use`, and `Valuations.revalue`
   * changes it.
   */
  readonly configure: (
    input: Settings.ConfigureInput,
  ) => Effect.Effect<
    Settings.Settings,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link InventorySettings} service.
 *
 * @example
 * ```ts
 * import * as InventorySettings from "@thomasfosterau/effect-biz/inventory/InventorySettings";
 *
 * console.log(InventorySettings.actions.action("configure")); // "inventory-settings:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class InventorySettings extends Context.Service<InventorySettings, Service>()(
  "@effect-biz/inventory/InventorySettings/InventorySettings",
) {}

/** What a provider writes of {@link InventorySettings}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("InventorySettings.get"),
      ),
      configure: Effect.fn("InventorySettings.configure")(function* (raw) {
        const input = yield* validated(Settings.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input);
      }),
    };
  });
