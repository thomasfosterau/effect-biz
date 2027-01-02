/**
 * Runs core's workflow of planning a warehouse,
 * `manufacturing/PlanningWorkflow`, over whichever provider of planning the
 * host has.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import * as PlanningWorkflow from "@thomasfosterau/effect-biz/manufacturing/PlanningWorkflow";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as TenantWorkflow from "@thomasfosterau/effect-biz/workflow/TenantWorkflow";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { asPlanner } from "./internal/planLookUp.js";

const isConflict = Schema.is(BizError.ConcurrencyConflict);

const isRefusal = Schema.is(BizError.BusinessRuleViolation);

/** From 200 ms, to once a minute. */
const backoff = Schedule.min([
  Schedule.exponential("200 millis", 1.5),
  Schedule.spaced("1 minute"),
]);

/**
 * Runs `PlanningWorkflow.Plan` on the current engine, as the system principal
 * `Planning.NAME` of core's module. A warehouse that changes while it is
 * planned is planned again, and so is one whose plan was cut short: applying
 * the next plan puts right whatever the last one left.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as PlanningRunner from "@thomasfosterau/effect-biz-orm/manufacturing/PlanningRunner";
 *
 * // Give it `Planning` and the workflow engine, and start the workflow from
 * // the host's schedule with the day as its `run`.
 * console.log(Layer.isLayer(PlanningRunner.layer)); // true
 * ```
 */
export const layer: Layer.Layer<never, never, WorkflowEngine.WorkflowEngine | Planning.Planning> =
  TenantWorkflow.toLayer(PlanningWorkflow.Plan, ({ companyId, warehouseId }) =>
    Activity.make({
      name: "plan",
      execute: Effect.gen(function* () {
        const planning = yield* Planning.Planning;
        const { id } = yield* planning.run({ warehouseId });
        yield* planning.apply(id);
      }).pipe(
        Tenancy.withCompany(companyId),
        asPlanner("Planning"),
        Effect.retry({ schedule: backoff, while: ({ _tag }) => _tag === "Unavailable" }),
        Effect.retry({
          schedule: backoff,
          times: 10,
          while: (error) =>
            isConflict(error) || (isRefusal(error) && error.code === "manufacturing.superseded"),
        }),
        Effect.orDie,
      ),
    }),
  );
