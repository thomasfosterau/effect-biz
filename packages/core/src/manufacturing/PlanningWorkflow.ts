/**
 * The workflow of planning a warehouse: it runs a plan, and applies it. What
 * runs it comes with the provider of planning. A host starts it as often as it
 * plans, from its own schedule.
 *
 * See {@link Plan} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Location from "../inventory/Location.js";
import * as Tenancy from "../Tenancy.js";
import * as TenantWorkflow from "../workflow/TenantWorkflow.js";

/**
 * Plans a warehouse and applies the plan. The same `run` of a warehouse is one
 * execution, however often it is started.
 *
 * @example
 * ```ts
 * import * as PlanningWorkflow from "@thomasfosterau/effect-biz/manufacturing/PlanningWorkflow";
 *
 * console.log(PlanningWorkflow.Plan.name); // "manufacturing.plan-warehouse"
 * ```
 */
export const Plan = TenantWorkflow.make("manufacturing.plan-warehouse", {
  payload: {
    /** The company whose warehouse it is. */
    companyId: Tenancy.CompanyId,
    /** The warehouse. */
    warehouseId: Location.WarehouseId,
    /** What this time is called, such as the day that it is for. */
    run: Schema.String,
  },
  idempotencyKey: ({ companyId, warehouseId, run }) => [companyId, warehouseId, run].join("/"),
});
