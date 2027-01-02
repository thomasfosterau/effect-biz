/**
 * Runs core's workflow of a planning run, `purchasing/ReplenishmentWorkflow`,
 * where purchasing is kept in the host's database.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Suggesting from "./internal/suggesting.js";
import { CatalogueStores } from "../catalogue/internal/stores.js";
import { PartyStores } from "../party/internal/stores.js";
import { PurchasingStores, type WithoutPurchasing } from "./internal/stores.js";
import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
import type * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Step from "@thomasfosterau/effect-biz/workflow/Step";
import * as TenantWorkflow from "@thomasfosterau/effect-biz/workflow/TenantWorkflow";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";

/**
 * Runs `ReplenishmentWorkflow.Replenish` on the current engine: what the
 * host's `ReplenishmentNeeds` says is needed becomes suggestions.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as ReplenishmentRunner from "@thomasfosterau/effect-biz-orm/purchasing/ReplenishmentRunner";
 * import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
 *
 * // Your own look at the stock instead.
 * const needs = Layer.succeed(
 *   ReplenishmentWorkflow.ReplenishmentNeeds,
 *   ReplenishmentWorkflow.ReplenishmentNeeds.of({ needs: () => Effect.succeed([]) }),
 * );
 *
 * export const runner = ReplenishmentRunner.layer.pipe(Layer.provide(needs));
 *
 * console.log(Layer.isLayer(runner)); // true
 * ```
 */
export const layer: Layer.Layer<
  never,
  never,
  | WorkflowEngine.WorkflowEngine
  | ReplenishmentWorkflow.ReplenishmentNeeds
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | WithoutPurchasing<Effect.Services<typeof Suggesting.makeSuggesting>>
> = TenantWorkflow.toLayer(ReplenishmentWorkflow.Replenish, ({ companyId, run, source }) =>
  Step.once({
    name: "suggest",
    execute: Effect.gen(function* () {
      const { needs } = yield* ReplenishmentWorkflow.ReplenishmentNeeds;
      const { suggest } = yield* Suggesting.makeSuggesting;
      yield* suggest(companyId, { run, source, needs: yield* needs(companyId, source) });
    }).pipe(
      Effect.catchTags({
        BusinessRuleViolation: Effect.die,
        InvalidTransition: Effect.die,
        NotFound: Effect.die,
        ValidationError: Effect.die,
      }),
    ),
  }),
).pipe(Layer.provide([PurchasingStores.layer, CatalogueStores.layer, PartyStores.layer]));
