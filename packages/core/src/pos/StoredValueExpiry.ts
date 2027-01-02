/**
 * The service that says how long the current company's gift cards and store
 * credit last, which a provider implements.
 *
 * See {@link StoredValueExpiry} for an example.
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
import * as ExpirySettings from "./ExpirySettings.js";

const verbs = ["read", "configure"] as const;

/** What a caller may do with how long cards and credit last. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StoredValueExpiry::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stored-value-expiry", Verb> =
  Authorization.catalogue({
    resource: "stored-value-expiry",
    entityType: ExpirySettings.ENTITY,
    verbs,
  });

/** The service's methods. */
export interface Service {
  /** The current company's settings; `None` for one that has set nothing, which has `ExpirySettings.unset`. */
  readonly get: Effect.Effect<
    Option.Option<ExpirySettings.ExpirySettings>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets how long the current company's cards and credit last; what is left
   * out stays. It counts from the next money that is put on one: the last day
   * of those there are stays as it is.
   */
  readonly configure: (
    input: ExpirySettings.ConfigureInput,
  ) => Effect.Effect<
    ExpirySettings.ExpirySettings,
    CommandError,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link StoredValueExpiry} service.
 *
 * @example
 * ```ts
 * import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
 *
 * console.log(StoredValueExpiry.actions.action("configure")); // "stored-value-expiry:configure"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class StoredValueExpiry extends Context.Service<StoredValueExpiry, Service>()(
  "@effect-biz/pos/StoredValueExpiry/StoredValueExpiry",
) {}

/** What a provider writes of {@link StoredValueExpiry}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      get: Effect.andThen(authorize("read", "*"), provider.get).pipe(
        Effect.withSpan("StoredValueExpiry.get"),
      ),
      configure: Effect.fn("StoredValueExpiry.configure")(function* (raw) {
        const input = yield* validated(ExpirySettings.ConfigureInput, raw);
        yield* authorize("configure", "*");
        return yield* provider.configure(input);
      }),
    };
  });
