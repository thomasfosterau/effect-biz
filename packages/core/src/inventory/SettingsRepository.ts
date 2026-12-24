/**
 * The persistence port for settings, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * settings through the module's services.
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
import * as Settings from "./Settings.js";

/** Settings as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Settings.ENTITY, Settings.Settings);

/** What a repository of settings does. */
export type Port = PortOf<typeof entity>;

/** A company has one of these. */
const keyOf = ({ companyId }: Settings.Settings): string => companyId;

/** The persistence port for settings, scoped to the current tenant. */
export class SettingsRepository extends Context.Service<SettingsRepository, Port>()(
  "@effect-biz/inventory/SettingsRepository/SettingsRepository",
) {}

/**
 * An in-memory repository of settings, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as SettingsRepository from "@thomasfosterau/effect-biz/inventory/SettingsRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* SettingsRepository.SettingsRepository;
 *   return (yield* repository.find({ eq: { negativeStock: "allow" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(SettingsRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<SettingsRepository> = Layer.effect(
  SettingsRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Settings.SettingsId, Settings.Settings>();
    const repository = Memory.repository(store, entity);
    return SettingsRepository.of({
      ...repository,
      ...(yield* claiming(Settings.ENTITY, keyOf, repository)),
    });
  }),
);
