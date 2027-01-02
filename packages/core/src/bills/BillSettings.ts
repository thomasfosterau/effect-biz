/**
 * The bill settings service, which a provider implements: how far off a bill
 * may be before the current company has somebody approve it.
 *
 * See {@link BillSettings} for an example.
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

/** What a caller may do with a company's bill settings. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `BillSettings::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"bill-settings", Verb> = Authorization.catalogue({
  resource: "bill-settings",
  entityType: Settings.ENTITY,
  verbs,
});

/** The bill settings service's methods. */
export interface Service {
  /** The current company's settings; `None` for one that has set nothing, which has `Settings.unset`. */
  readonly get: Effect.Effect<
    Option.Option<Settings.Settings>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets how far off the current company's bills may be; what is left out
   * stays. It counts from the next bill that is submitted.
   */
  readonly configure: (
    input: Settings.ConfigureInput,
  ) => Effect.Effect<Settings.Settings, CommandError, CallContext | Tenancy.CompanyContext>;
}

/**
 * The {@link BillSettings} service.
 *
 * @example
 * ```ts
 * import * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";
 *
 * console.log(BillSettings.actions.action("configure")); // "bill-settings:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class BillSettings extends Context.Service<BillSettings, Service>()(
  "@effect-biz/bills/BillSettings/BillSettings",
) {}

/** What a provider writes of {@link BillSettings}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("BillSettings.get"),
      ),
      configure: Effect.fn("BillSettings.configure")(function* (raw) {
        const input = yield* validated(Settings.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input);
      }),
    };
  });
