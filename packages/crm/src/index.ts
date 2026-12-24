/**
 * Customer relationships: the people and organisations who may become
 * customers, and turning them into ones. See {@link name} for an example.
 *
 * @module
 */

/**
 * The published name of this package, for diagnostics and logging.
 *
 * @example
 * ```ts
 * import { name } from "@thomasfosterau/effect-biz-crm";
 *
 * console.log(name); // "@thomasfosterau/effect-biz-crm"
 * ```
 */
export const name = "@thomasfosterau/effect-biz-crm";

export * as Lead from "./Lead.js";
export * as LeadEvent from "./LeadEvent.js";
export * as LeadRepository from "./LeadRepository.js";
export * as Leads from "./Leads.js";
export * as LeadScoring from "./LeadScoring.js";
export * as LeadSubscriber from "./LeadSubscriber.js";
