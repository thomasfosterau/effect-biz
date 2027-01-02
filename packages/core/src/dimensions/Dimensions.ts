/**
 * The dimension service, which a provider implements: what a tenant tells its
 * figures apart by.
 *
 * See {@link Dimensions} for an example.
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
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Dimension from "./Dimension.js";

/** What a caller may do with dimensions. */
export type { Verb };

/** The actions this service authorises, on `Dimension::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"dimension", Verb> = Authorization.catalogue({
  resource: "dimension",
  entityType: Dimension.ENTITY,
  verbs,
});

/** What a command on a dimension fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

/** The dimension service's methods. */
export interface Service extends Crud<Dimension.Dimension, Dimension.DimensionId> {
  /** Creates a dimension. A code that another has, archived or not, is `AlreadyExists`. */
  readonly create: (
    input: Dimension.CreateInput,
  ) => Effect.Effect<Dimension.Dimension, ChangeError | BizError.AlreadyExists, CallContext>;
  /** Changes a dimension. What was written with it keeps it. */
  readonly update: (
    id: Dimension.DimensionId,
    input: Dimension.UpdateInput,
    version?: number,
  ) => Effect.Effect<Dimension.Dimension, ChangeError, CallContext>;
}

/**
 * The {@link Dimensions} service.
 *
 * @example
 * ```ts
 * import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
 *
 * console.log(Dimensions.actions.action("create")); // "dimension:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Dimensions extends Context.Service<Dimensions, Service>()(
  "@effect-biz/dimensions/Dimensions/Dimensions",
) {}

/** What a provider writes of {@link Dimensions}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Dimensions.create")(function* (raw) {
        const input = yield* validated(Dimension.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Dimensions.update")(function* (id, raw, version) {
        const input = yield* validated(Dimension.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Dimensions.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Dimensions.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Dimensions.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Dimensions.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
