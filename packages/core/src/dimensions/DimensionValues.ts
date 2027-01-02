/**
 * The service of dimensions' values, which a provider implements: a tenant's
 * cost centres, projects and the like.
 *
 * See {@link DimensionValues} for an example.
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
import type * as DimensionSet from "../DimensionSet.js";
import type * as Provider from "../Provider.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as DimensionValue from "./DimensionValue.js";

/** What a caller may do with values of dimensions. */
export type { Verb };

/** The actions this service authorises, on `DimensionValue::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"dimension-value", Verb> = Authorization.catalogue({
  resource: "dimension-value",
  entityType: DimensionValue.ENTITY,
  verbs,
});

/** What a command on a value fails with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

/** The methods of the service. */
export interface Service extends Omit<
  Crud<DimensionValue.DimensionValue, DimensionSet.ValueId>,
  "archive"
> {
  /** Adds a value to a dimension. A code that another of its values has, archived or not, is `AlreadyExists`. */
  readonly create: (
    input: DimensionValue.CreateInput,
  ) => Effect.Effect<
    DimensionValue.DimensionValue,
    ChangeError | BizError.AlreadyExists,
    CallContext
  >;
  /**
   * Changes a value. What was written with it keeps it. Give it a last day to
   * retire it, and `replacedById` too to merge it into another. It may not be
   * part of itself (`dimensions.value-cycle`), or come to take its own place
   * (`dimensions.replacement-cycle`), through any other.
   */
  readonly update: (
    id: DimensionSet.ValueId,
    input: DimensionValue.UpdateInput,
    version?: number,
  ) => Effect.Effect<DimensionValue.DimensionValue, ChangeError, CallContext>;
  /**
   * These values, all that each is part of and all that takes the place of
   * each, in no order, archived or not. An id that is no value is left out.
   */
  readonly related: (
    ids: ReadonlyArray<DimensionSet.ValueId>,
  ) => Effect.Effect<
    ReadonlyArray<DimensionValue.DimensionValue>,
    BizError.Forbidden | BizError.Unavailable,
    CallContext
  >;
  /**
   * Archives a value, unless one that is not archived is part of it or is
   * replaced by it (`dimensions.value-in-use`).
   */
  readonly archive: (
    id: DimensionSet.ValueId,
    version?: number,
  ) => Effect.Effect<DimensionValue.DimensionValue, ChangeError, CallContext>;
}

/**
 * The {@link DimensionValues} service.
 *
 * @example
 * ```ts
 * import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
 *
 * console.log(DimensionValues.actions.action("create")); // "dimension-value:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class DimensionValues extends Context.Service<DimensionValues, Service>()(
  "@effect-biz/dimensions/DimensionValues/DimensionValues",
) {}

/** What a provider writes of {@link DimensionValues}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("DimensionValues.create")(function* (raw) {
        const input = yield* validated(DimensionValue.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("DimensionValues.update")(function* (id, raw, version) {
        const input = yield* validated(DimensionValue.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("DimensionValues.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("DimensionValues.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("DimensionValues.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      related: Effect.fn("DimensionValues.related")(function* (ids) {
        yield* authorize("list", "*");
        return yield* provider.related(ids);
      }),
      find: Effect.fn("DimensionValues.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
