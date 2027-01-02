/**
 * The service of the dimensions that records give by default, which a
 * provider implements.
 *
 * See {@link DimensionDefaults} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as EntityRef from "../EntityRef.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Defaults from "./Defaults.js";

const verbs = ["read", "set"] as const;

/** What a caller may do with records' defaults. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `DimensionDefaults::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"dimension-defaults", Verb> = Authorization.catalogue(
  { resource: "dimension-defaults", entityType: Defaults.ENTITY, verbs },
);

/** The methods of the service. */
export interface Service {
  /** What some records give the current company's lines, in no order. A record that gives nothing is left out. */
  readonly of: (
    records: ReadonlyArray<EntityRef.EntityRef>,
  ) => Effect.Effect<
    ReadonlyArray<Defaults.Defaults>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext | Tenancy.CompanyContext
  >;
  /**
   * Sets what a record gives the current company's lines. It names the
   * tenant's own dimensions (`dimensions.unknown-dimension`) and each one's own
   * values (`dimensions.unknown-value`). Nothing checks that the record exists.
   */
  readonly set: (
    input: Defaults.SetInput,
  ) => Effect.Effect<
    Defaults.Defaults,
    CommandError | BizError.BusinessRuleViolation,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link DimensionDefaults} service.
 *
 * @example
 * ```ts
 * import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
 *
 * console.log(DimensionDefaults.actions.action("set")); // "dimension-defaults:set"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class DimensionDefaults extends Context.Service<DimensionDefaults, Service>()(
  "@effect-biz/dimensions/DimensionDefaults/DimensionDefaults",
) {}

/** What a provider writes of {@link DimensionDefaults}: it holds them to `Settings.check`. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      of: Effect.fn("DimensionDefaults.of")(function* (records) {
        yield* authorize("read", "*");
        return yield* provider.of(records);
      }),
      set: Effect.fn("DimensionDefaults.set")(function* (raw) {
        const input = yield* validated(Defaults.SetInput, raw);
        yield* authorize("set", "*");
        return yield* provider.set(input);
      }),
    };
  });
