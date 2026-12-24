/**
 * The workflow of a planning run: asks the host what a company needs, and
 * suggests what to order for it, once for each run.
 *
 * A host starts it as often as it plans, from its own schedule, or from an
 * event with `WorkflowSubscriber.start`.
 *
 * See {@link Replenish} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import type * as BizError from "../BizError.js";
import type * as Subscriber from "../Subscriber.js";
import * as Tenancy from "../Tenancy.js";
import type * as UnitOfWork from "../UnitOfWork.js";
import * as Step from "../workflow/Step.js";
import * as TenantWorkflow from "../workflow/TenantWorkflow.js";
import * as Suggesting from "./internal/suggesting.js";
import * as Suggestion from "./Suggestion.js";

/** The port that knows what a company needs: inventory's reorder points, or a plan. */
export class ReplenishmentNeeds extends Context.Service<
  ReplenishmentNeeds,
  {
    /** What a company needs now, less what is on order. */
    readonly needs: (
      companyId: Tenancy.CompanyId,
      source: Suggestion.Source,
    ) => Effect.Effect<ReadonlyArray<Suggestion.Need>, BizError.Unavailable, Tenancy.TenantContext>;
  }
>()("@effect-biz/purchasing/ReplenishmentWorkflow/ReplenishmentNeeds") {}

/**
 * The workflow of one planning run. The same `run` of a company is one
 * execution, however often it is started.
 *
 * @example
 * ```ts
 * import * as ReplenishmentWorkflow from "@thomasfosterau/effect-biz/purchasing/ReplenishmentWorkflow";
 *
 * console.log(ReplenishmentWorkflow.Replenish.name); // "purchasing.replenish"
 * ```
 */
export const Replenish = TenantWorkflow.make("purchasing.replenish", {
  payload: {
    /** The company. */
    companyId: Tenancy.CompanyId,
    /** The run, such as the day it is for. */
    run: Schema.String,
    /** What says that something is needed. */
    source: Suggestion.Source,
  },
  idempotencyKey: ({ companyId, run, source }) => `${companyId}/${source}/${run}`,
});

/** Runs {@link Replenish} on the current engine. */
export const layer: Layer.Layer<
  never,
  never,
  | WorkflowEngine.WorkflowEngine
  | ReplenishmentNeeds
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | Effect.Services<typeof Suggesting.makeSuggesting>
> = TenantWorkflow.toLayer(Replenish, ({ companyId, run, source }) =>
  Step.once({
    name: "suggest",
    execute: Effect.gen(function* () {
      const { needs } = yield* ReplenishmentNeeds;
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
);
