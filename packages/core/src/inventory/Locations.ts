/**
 * The location service: the zones, aisles and bins of a warehouse.
 *
 * Locations are a tree. Moving one takes all that is within it along, and
 * the stock in them stays where it is. A location is archived once it and
 * all that is within it are empty.
 *
 * See {@link Locations} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import { type Crud, type Verb, verbs } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import * as Location from "./Location.js";
import type * as Warehouses from "./Warehouses.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** What a caller may do with locations. */
export type { Verb };

/** The actions this service authorises, on `StockLocation::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-location", Verb> = Authorization.catalogue({
  resource: "stock-location",
  entityType: Location.ENTITY,
  verbs,
});

/** What a command on a location gives. */
type Changed = Effect.Effect<Location.Location, Warehouses.ChangeError, Parties.CallContext>;

/** The location service's shape. */
export interface Service extends Omit<
  Crud<Location.Location, Location.LocationId, Location.LocationQuery>,
  "archive"
> {
  /** Creates a location. A code that another of the warehouse's has is `AlreadyExists`. */
  readonly create: (input: Location.CreateInput) => Changed;
  /** Changes a location, but not where it is: `move` does that. */
  readonly update: (
    id: Location.LocationId,
    input: Location.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Puts a location, and all that is within it, within another of the same
   * warehouse, or at its root. It takes `stock-location:update`.
   */
  readonly move: (
    id: Location.LocationId,
    parentId: Option.Option<Location.LocationId>,
    version?: number,
  ) => Changed;
  /**
   * Archives an empty location that has nothing active within it. One with
   * stock, or that its warehouse uses by default, is refused.
   */
  readonly archive: (id: Location.LocationId, version?: number) => Changed;
}

/**
 * The {@link Locations} service.
 *
 * @example
 * ```ts
 * import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
 *
 * console.log(Locations.actions.action("archive")); // "stock-location:archive"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Locations extends Context.Service<Locations, Service>()(
  "@effect-biz/inventory/Locations/Locations",
) {}

/** What a provider writes of {@link Locations}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Locations.create")(function* (raw) {
        const input = yield* validated(Location.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Locations.update")(function* (id, raw, version) {
        const input = yield* validated(Location.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      move: Effect.fn("Locations.move")(function* (id, parentId, version) {
        yield* authorize("update", id);
        return yield* provider.move(id, parentId, version);
      }),
      archive: Effect.fn("Locations.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      get: Effect.fn("Locations.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Locations.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      restore: Effect.fn("Locations.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
