/**
 * The store service, which a provider implements: where a company sells at
 * the counter.
 *
 * See {@link Stores} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import {
  type CallContext,
  type CommandError,
  type Crud,
  guarded,
  type Verb,
  verbs,
} from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Store from "./Store.js";

/** What a caller may do with stores. */
export type { Verb };

/** The actions this service authorises, on `Store::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"store", Verb> = Authorization.catalogue({
  resource: "store",
  entityType: Store.ENTITY,
  verbs,
});

/** What a command on a store fails with. */
export type ChangeError = CommandError | BizError.AlreadyExists | BizError.BusinessRuleViolation;

/** The store service's methods. */
export interface Service extends Omit<Crud<Store.Store, Store.StoreId>, "archive"> {
  /**
   * Creates a store of the current company. A code that another of its stores
   * has is `AlreadyExists`. The warehouse, its location and the price list are
   * the company's own, and none is archived.
   */
  readonly create: (
    input: Store.CreateInput,
  ) => Effect.Effect<Store.Store, ChangeError, CallContext | Tenancy.CompanyContext>;
  /**
   * Changes a store. A price list in another currency is refused
   * (`pos.price-list-currency`).
   */
  readonly update: (
    id: Store.StoreId,
    input: Store.UpdateInput,
    version?: number,
  ) => Effect.Effect<Store.Store, ChangeError, CallContext>;
  /** Archives a store whose registers all are: `pos.store-in-use` otherwise. */
  readonly archive: (
    id: Store.StoreId,
    version?: number,
  ) => Effect.Effect<Store.Store, CommandError | BizError.BusinessRuleViolation, CallContext>;
}

/**
 * The {@link Stores} service.
 *
 * @example
 * ```ts
 * import * as Stores from "@thomasfosterau/effect-biz/pos/Stores";
 *
 * console.log(Stores.actions.action("create")); // "store:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Stores extends Context.Service<Stores, Service>()("@effect-biz/pos/Stores/Stores") {}

/** What a provider writes of {@link Stores}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("Stores", authorize, provider),
      create: Effect.fn("Stores.create")(function* (raw) {
        const input = yield* validated(Store.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Stores.update")(function* (id, raw, version) {
        const input = yield* validated(Store.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
