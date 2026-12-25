/**
 * The warehouse service: creates and changes a company's warehouses.
 *
 * A new warehouse has a location for each thing that happens in one: where
 * goods arrive, are kept, are inspected, are packed and are thrown away, and
 * one for what is on its way there. A warehouse is archived once it is empty.
 *
 * See {@link Warehouses} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { type Crud, type Verb, verbs } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Tenancy from "../Tenancy.js";
import * as Warehouse from "./Warehouse.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** What a caller may do with warehouses. */
export type { Verb };

/** The actions this service authorises, on `Warehouse::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"warehouse", Verb> = Authorization.catalogue({
  resource: "warehouse",
  entityType: Warehouse.ENTITY,
  verbs,
});

/** What a command on a warehouse or a location fails with. */
export type ChangeError =
  | Parties.CommandError
  | BizError.AlreadyExists
  | BizError.BusinessRuleViolation;

/** The warehouse service's shape. */
export interface Service extends Omit<Crud<Warehouse.Warehouse, Warehouse.WarehouseId>, "archive"> {
  /**
   * Creates a warehouse of the current company, with its first locations. A
   * code that another of the company's has is `AlreadyExists`.
   */
  readonly create: (
    input: Warehouse.CreateInput,
  ) => Effect.Effect<
    Warehouse.Warehouse,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes a warehouse. Its defaults are locations of its own. */
  readonly update: (
    id: Warehouse.WarehouseId,
    input: Warehouse.UpdateInput,
    version?: number,
  ) => Effect.Effect<Warehouse.Warehouse, ChangeError, Parties.CallContext>;
  /** Archives an empty warehouse: nothing goes to it. One with stock is refused. */
  readonly archive: (
    id: Warehouse.WarehouseId,
    version?: number,
  ) => Effect.Effect<Warehouse.Warehouse, ChangeError, Parties.CallContext>;
}

/**
 * The {@link Warehouses} service.
 *
 * @example
 * ```ts
 * import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
 *
 * console.log(Warehouses.actions.action("create")); // "warehouse:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Warehouses extends Context.Service<Warehouses, Service>()(
  "@effect-biz/inventory/Warehouses/Warehouses",
) {}

/** What a provider writes of {@link Warehouses}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Warehouses.create")(function* (raw) {
        const input = yield* validated(Warehouse.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Warehouses.update")(function* (id, raw, version) {
        const input = yield* validated(Warehouse.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("Warehouses.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      get: Effect.fn("Warehouses.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Warehouses.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      restore: Effect.fn("Warehouses.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
