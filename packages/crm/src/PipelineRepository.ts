/**
 * The persistence port for pipelines, and its in-memory layer.
 *
 * `./Pipelines` is how a host uses a pipeline: a repository checks no policy,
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
import type * as Pipeline from "./Pipeline.js";
import * as Commands from "./internal/pipelines.js";
import type { PortOf } from "./internal/service.js";

/** The shape of {@link PipelineRepository}: its `find` is by company and name. */
export type Port = PortOf<typeof Commands.entity>;

/** The persistence port for pipelines, scoped to the current tenant. */
export class PipelineRepository extends Context.Service<PipelineRepository, Port>()(
  "@effect-biz-crm/PipelineRepository/PipelineRepository",
) {}

/** A pipeline as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of pipelines, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as PipelineRepository from "@thomasfosterau/effect-biz-crm/PipelineRepository";
 *
 * const program = Effect.gen(function* () {
 *   const pipelines = yield* PipelineRepository.PipelineRepository;
 *   return (yield* pipelines.find({ sort: [{ field: "name" }] })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(PipelineRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<PipelineRepository> = Layer.effect(
  PipelineRepository,
  Effect.map(Memory.makeStore<Pipeline.PipelineId, Pipeline.Pipeline>(), (store) =>
    PipelineRepository.of(Memory.repository(store, entity)),
  ),
);
