/**
 * The persistence port for consents, and its in-memory layer.
 *
 * `./Consents` is how a host uses a consent: a repository checks no policy,
 * and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Memory from "@thomasfosterau/effect-biz/Memory";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Consent from "./Consent.js";
import * as Commands from "./internal/consents.js";
import type { PortOf } from "./internal/service.js";

/** The shape of {@link ConsentRepository}: its `find` is by party, channel and status. */
export type Port = PortOf<typeof Commands.entity>;

/** The persistence port for consents, scoped to the current tenant. */
export class ConsentRepository extends Context.Service<ConsentRepository, Port>()(
  "@effect-biz-crm/ConsentRepository/ConsentRepository",
) {}

/** A consent as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of consents, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ConsentRepository from "@thomasfosterau/effect-biz-crm/ConsentRepository";
 *
 * const program = Effect.gen(function* () {
 *   const consents = yield* ConsentRepository.ConsentRepository;
 *   return (yield* consents.find({ eq: { channel: "email", status: "granted" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ConsentRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ConsentRepository> = Layer.effect(
  ConsentRepository,
  Effect.map(Memory.makeStore<Consent.ConsentId, Consent.Consent>(), (store) =>
    ConsentRepository.of(Memory.repository(store, entity)),
  ),
);
