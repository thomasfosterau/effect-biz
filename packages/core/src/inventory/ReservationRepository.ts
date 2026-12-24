/**
 * The persistence port for reservations, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * reservations through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Entity from "../Entity.js";
import { type PortOf } from "../internal/service.js";
import * as Memory from "../Memory.js";
import { claiming } from "../internal/claiming.js";
import * as Reservation from "./Reservation.js";

/** Reservations as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Reservation.ENTITY, Reservation.Reservation);

/** What a repository of reservations does. */
export type Port = PortOf<typeof entity>;

/** A line of a document has one reservation of each variant. */
const keyOf = ({ companyId, documentId, lineId, variantId }: Reservation.Reservation): string =>
  [companyId, documentId, lineId, variantId].join("/");

/** The persistence port for reservations, scoped to the current tenant. */
export class ReservationRepository extends Context.Service<ReservationRepository, Port>()(
  "@effect-biz/inventory/ReservationRepository/ReservationRepository",
) {}

/**
 * An in-memory repository of reservations, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ReservationRepository from "@thomasfosterau/effect-biz/inventory/ReservationRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* ReservationRepository.ReservationRepository;
 *   return (yield* repository.find({ eq: { status: "active" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ReservationRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ReservationRepository> = Layer.effect(
  ReservationRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Reservation.ReservationId, Reservation.Reservation>();
    const repository = Memory.repository(store, entity);
    return ReservationRepository.of({
      ...repository,
      ...(yield* claiming(Reservation.ENTITY, keyOf, repository)),
    });
  }),
);
