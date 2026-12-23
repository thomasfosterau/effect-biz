/**
 * The persistence port for customer and supplier profiles, and its in-memory
 * layer. `./Profiles` is how a host changes one.
 *
 * See {@link ProfileRepository} for an example.
 *
 * @module
 */

import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Commands from "./internal/profileCommands.js";
import type * as Profile from "./Profile.js";

/** A repository of an entity's rows, its own commands included. */
type PortOf<E> =
  E extends Entity.Entity<infer A, infer K, infer T, infer Event>
    ? Repository.Port<A, K> & Entity.Repository<A, K, T, Event>
    : never;

/**
 * The persistence port for profiles, scoped to the current tenant: a
 * conventional `Repository.Port` for each kind.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz-party/ProfileRepository";
 *
 * const onHold = Effect.gen(function* () {
 *   const { customers } = yield* ProfileRepository.ProfileRepository;
 *   return (yield* customers.find({ eq: { onCreditHold: true } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const program = onHold.pipe(
 *   Effect.provide(ProfileRepository.layerMemory),
 *   Tenancy.withTenant(tenant),
 * );
 * console.log(Effect.runSync(program)); // 0
 * ```
 */
export class ProfileRepository extends Context.Service<
  ProfileRepository,
  {
    /** The customer profiles. */
    readonly customers: PortOf<typeof Commands.customerEntity>;
    /** The supplier profiles. */
    readonly suppliers: PortOf<typeof Commands.supplierEntity>;
  }
>()("@effect-biz-party/ProfileRepository/ProfileRepository") {}

/** A customer profile as an effect-domain type and aggregate, for the layers that store it. */
export const customerEntity = Commands.customerEntity;

/** A supplier profile as an effect-domain type and aggregate, for the layers that store it. */
export const supplierEntity = Commands.supplierEntity;

/** An in-memory {@link ProfileRepository} over core's `Memory`, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<ProfileRepository> = Layer.effect(
  ProfileRepository,
  Effect.zipWith(
    Memory.makeStore<Profile.ProfileId, Profile.CustomerProfile>(),
    Memory.makeStore<Profile.ProfileId, Profile.SupplierProfile>(),
    (customers, suppliers) =>
      ProfileRepository.of({
        customers: Memory.repository(customers, customerEntity),
        suppliers: Memory.repository(suppliers, supplierEntity),
      }),
  ),
);
