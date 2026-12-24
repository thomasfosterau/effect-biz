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

export * as Activities from "./Activities.js";
export * as Activity from "./Activity.js";
export * as ActivityEvent from "./ActivityEvent.js";
export * as ActivityRepository from "./ActivityRepository.js";
export * as ActivitySubscriber from "./ActivitySubscriber.js";
export * as Consent from "./Consent.js";
export * as ConsentEvent from "./ConsentEvent.js";
export * as ConsentRepository from "./ConsentRepository.js";
export * as ConsentSubscriber from "./ConsentSubscriber.js";
export * as Consents from "./Consents.js";
export * as Forecast from "./Forecast.js";
export * as Lead from "./Lead.js";
export * as LeadEvent from "./LeadEvent.js";
export * as LeadRepository from "./LeadRepository.js";
export * as LeadScoring from "./LeadScoring.js";
export * as LeadSubscriber from "./LeadSubscriber.js";
export * as Leads from "./Leads.js";
export * as Opportunities from "./Opportunities.js";
export * as Opportunity from "./Opportunity.js";
export * as OpportunityEvent from "./OpportunityEvent.js";
export * as OpportunityRepository from "./OpportunityRepository.js";
export * as OpportunitySubscriber from "./OpportunitySubscriber.js";
export * as Pipeline from "./Pipeline.js";
export * as PipelineEvent from "./PipelineEvent.js";
export * as PipelineRepository from "./PipelineRepository.js";
export * as Pipelines from "./Pipelines.js";
export * as Segment from "./Segment.js";
export * as SegmentEvent from "./SegmentEvent.js";
export * as SegmentRepository from "./SegmentRepository.js";
export * as SegmentSubscriber from "./SegmentSubscriber.js";
export * as Segments from "./Segments.js";
export * as Timeline from "./Timeline.js";
export * as Sql from "./Sql.js";
