/**
 * The workflow of a planning run: asks the host what a company needs, and
 * suggests what to order for it, once for each run.
 *
 * What runs it comes with the provider of purchasing. A host starts it as often as it plans, from its own schedule, or from an
 * event with `WorkflowSubscriber.start`.
 *
 * See {@link Replenish} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as Tenancy from "../Tenancy.js";
import * as TenantWorkflow from "../workflow/TenantWorkflow.js";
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
