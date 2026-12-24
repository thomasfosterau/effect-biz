/**
 * The persistence port for segments, and its in-memory layer.
 *
 * `./Segments` is how a host uses a segment: a repository checks no policy,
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
import type * as Segment from "./Segment.js";
import * as Commands from "./internal/segments.js";
import type { PortOf } from "./internal/service.js";

/** The shape of {@link SegmentRepository}: its `find` is by name. */
export type Port = PortOf<typeof Commands.entity>;

/** The persistence port for segments, scoped to the current tenant. */
export class SegmentRepository extends Context.Service<SegmentRepository, Port>()(
  "@effect-biz-crm/SegmentRepository/SegmentRepository",
) {}

/** A segment as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of segments, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as SegmentRepository from "@thomasfosterau/effect-biz-crm/SegmentRepository";
 *
 * const program = Effect.gen(function* () {
 *   const segments = yield* SegmentRepository.SegmentRepository;
 *   return (yield* segments.find({ sort: [{ field: "name" }] })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(SegmentRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<SegmentRepository> = Layer.effect(
  SegmentRepository,
  Effect.map(Memory.makeStore<Segment.SegmentId, Segment.Segment>(), (store) =>
    SegmentRepository.of(Memory.repository(store, entity)),
  ),
);
