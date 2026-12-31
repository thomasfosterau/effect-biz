/**
 * The CRM's services over `effect/rpc`, a group for each part of it, so that
 * a host serves the parts it uses. {@link LeadFormRpcs} is apart from
 * {@link LeadRpcs}, so that a website's client has no command, and no schema,
 * that reads a lead.
 *
 * See {@link layerLeads} for an example.
 *
 * @module
 */

import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Party from "../party/Party.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Activity from "./Activity.js";
import * as Consent from "./Consent.js";
import * as Forecast from "./Forecast.js";
import * as Internal from "./internal/api.js";
import * as Lead from "./Lead.js";
import * as Opportunity from "./Opportunity.js";
import * as Pipeline from "./Pipeline.js";
import * as Segment from "./Segment.js";
import * as Timeline from "./Timeline.js";

const { ActivityId: activityId } = Activity;
const { LeadId: leadId } = Lead;
const { OpportunityId: opportunityId } = Opportunity;
const { PartyId: partyId } = Party;
const { PipelineId: pipelineId } = Pipeline;
const { SegmentId: segmentId } = Segment;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** Every command and query of `Leads`, but `capture`, which is a visitor's. */
export const LeadRpcs = RpcGroup.make(
  Rpc.make("lead.create", { payload: Lead.CreateInput, success: Lead.Lead, error }),
  Rpc.make("lead.get", { payload: { id: leadId }, success: Lead.Lead, error }),
  Rpc.make("lead.list", { payload: Internal.SearchLeads, success: Api.page(Lead.Lead), error }),
  Rpc.make("lead.find-duplicates", {
    payload: { id: leadId },
    success: Schema.Struct({
      parties: Schema.Array(Internal.Candidate),
      leads: Schema.Array(Lead.Lead),
    }),
    error,
  }),
  Rpc.make("lead.update", {
    payload: { id: leadId, input: Lead.UpdateInput, version },
    success: Lead.Lead,
    error,
  }),
  Rpc.make("lead.rescore", { payload: { id: leadId }, success: Lead.Lead, error }),
  Rpc.make("lead.assign", {
    payload: { id: leadId, owner: Party.Account, version },
    success: Lead.Lead,
    error,
  }),
  Rpc.make("lead.unassign", { payload: { id: leadId, version }, success: Lead.Lead, error }),
  Rpc.make("lead.set-status", {
    payload: { id: leadId, status: Lead.OpenStatus, version },
    success: Lead.Lead,
    error,
  }),
  Rpc.make("lead.disqualify", {
    payload: { id: leadId, reason: Lead.DisqualifiedReason, version },
    success: Lead.Lead,
    error,
  }),
  Rpc.make("lead.convert", {
    payload: { id: leadId, input: Lead.ConvertInput, version },
    success: Lead.Lead,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("leads.")
  .middleware(Api.RpcContext);

/** What a website's form calls. It answers with nothing, so a visitor never learns whether they are known. */
export const LeadFormRpcs = RpcGroup.make(
  Rpc.make("lead.capture", { payload: Lead.CaptureInput, success: Schema.Void, error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("lead-forms.")
  .middleware(Api.RpcContext);

/** Every command and query of `Consents` and `Segments`. */
export const MarketingRpcs = RpcGroup.make(
  Rpc.make("consent.for-party", {
    payload: { partyId },
    success: Schema.Array(Consent.Consent),
    error,
  }),
  Rpc.make("consent.granted", {
    payload: { partyIds: Schema.Array(partyId), channel: Consent.Channel },
    success: Schema.Array(partyId),
    error,
  }),
  Rpc.make("consent.grant", {
    payload: { partyId, input: Consent.GrantInput },
    success: Consent.Consent,
    error,
  }),
  Rpc.make("consent.import", {
    payload: { partyId, input: Consent.ImportInput },
    success: Consent.Consent,
    error,
  }),
  Rpc.make("consent.unsubscribe", {
    payload: { partyId, input: Consent.UnsubscribeInput },
    success: Schema.Array(Consent.Consent),
    error,
  }),
  Rpc.make("segment.create", { payload: Segment.CreateInput, success: Segment.Segment, error }),
  Rpc.make("segment.get", { payload: { id: segmentId }, success: Segment.Segment, error }),
  Rpc.make("segment.list", {
    payload: Internal.ListSegments,
    success: Api.page(Segment.Segment),
    error,
  }),
  Rpc.make("segment.update", {
    payload: { id: segmentId, input: Segment.UpdateInput, version },
    success: Segment.Segment,
    error,
  }),
  Rpc.make("segment.add-members", {
    payload: { id: segmentId, partyIds: Segment.Members, version },
    success: Segment.Segment,
    error,
  }),
  Rpc.make("segment.remove-members", {
    payload: { id: segmentId, partyIds: Segment.Members, version },
    success: Segment.Segment,
    error,
  }),
  Rpc.make("segment.archive", {
    payload: { id: segmentId, version },
    success: Segment.Segment,
    error,
  }),
  Rpc.make("segment.restore", {
    payload: { id: segmentId, version },
    success: Segment.Segment,
    error,
  }),
  Rpc.make("segment.evaluate", {
    payload: { id: segmentId, options: Internal.EvaluateOptions, page: Api.PageRequest },
    success: Api.page(Party.Party),
    error,
  }),
  Rpc.make("segment.preview", {
    payload: {
      criteria: Segment.Criteria,
      options: Internal.EvaluateOptions,
      page: Api.PageRequest,
    },
    success: Api.page(Party.Party),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("marketing.")
  .middleware(Api.RpcContext);

/** Every command and query of `Activities` and `Timeline`, but `raiseReminders`, which the host runs on a schedule. */
export const ActivityRpcs = RpcGroup.make(
  Rpc.make("activity.log", { payload: Activity.LogInput, success: Activity.Activity, error }),
  Rpc.make("activity.plan", { payload: Activity.PlanInput, success: Activity.Activity, error }),
  Rpc.make("activity.get", { payload: { id: activityId }, success: Activity.Activity, error }),
  Rpc.make("activity.list", {
    payload: Internal.SearchActivities,
    success: Api.page(Activity.Activity),
    error,
  }),
  Rpc.make("activity.update", {
    payload: { id: activityId, input: Activity.UpdateInput, version },
    success: Activity.Activity,
    error,
  }),
  Rpc.make("activity.complete", {
    payload: { id: activityId, input: Activity.CompleteInput, version },
    success: Activity.Activity,
    error,
  }),
  Rpc.make("activity.cancel", {
    payload: { id: activityId, version },
    success: Activity.Activity,
    error,
  }),
  Rpc.make("activity.reopen", {
    payload: { id: activityId, version },
    success: Activity.Activity,
    error,
  }),
  Rpc.make("activity.archive", {
    payload: { id: activityId, version },
    success: Activity.Activity,
    error,
  }),
  Rpc.make("activity.restore", {
    payload: { id: activityId, version },
    success: Activity.Activity,
    error,
  }),
  Rpc.make("timeline.for-party", {
    payload: { partyId, filter: Timeline.Filter, page: Api.PageRequest },
    success: Api.page(Timeline.Entry),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("activities.")
  .middleware(Api.RpcContext);

/** Every command and query of `Pipelines` and `Opportunities`. */
export const OpportunityRpcs = RpcGroup.make(
  Rpc.make("pipeline.create", { payload: Pipeline.CreateInput, success: Pipeline.Pipeline, error }),
  Rpc.make("pipeline.get", { payload: { id: pipelineId }, success: Pipeline.Pipeline, error }),
  Rpc.make("pipeline.list", {
    payload: Internal.ListPipelines,
    success: Api.page(Pipeline.Pipeline),
    error,
  }),
  Rpc.make("pipeline.update", {
    payload: { id: pipelineId, input: Pipeline.UpdateInput, version },
    success: Pipeline.Pipeline,
    error,
  }),
  Rpc.make("pipeline.archive", {
    payload: { id: pipelineId, version },
    success: Pipeline.Pipeline,
    error,
  }),
  Rpc.make("pipeline.restore", {
    payload: { id: pipelineId, version },
    success: Pipeline.Pipeline,
    error,
  }),
  Rpc.make("opportunity.create", {
    payload: Opportunity.CreateInput,
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.convert-lead", {
    payload: { leadId, input: Opportunity.ConvertInput, version },
    success: Schema.Struct({ lead: Lead.Lead, opportunity: Opportunity.Opportunity }),
    error,
  }),
  Rpc.make("opportunity.get", {
    payload: { id: opportunityId },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.list", {
    payload: Internal.SearchOpportunities,
    success: Api.page(Opportunity.Opportunity),
    error,
  }),
  Rpc.make("opportunity.find-rotting", {
    payload: { pipelineId, page: Api.PageRequest },
    success: Api.page(Opportunity.Opportunity),
    error,
  }),
  Rpc.make("opportunity.update", {
    payload: { id: opportunityId, input: Opportunity.UpdateInput, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.move", {
    payload: { id: opportunityId, input: Opportunity.MoveInput, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.win", {
    payload: { id: opportunityId, input: Opportunity.CloseInput, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.lose", {
    payload: { id: opportunityId, input: Opportunity.CloseInput, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.reopen", {
    payload: { id: opportunityId, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.archive", {
    payload: { id: opportunityId, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.restore", {
    payload: { id: opportunityId, version },
    success: Opportunity.Opportunity,
    error,
  }),
  Rpc.make("opportunity.forecast", {
    payload: Forecast.ForecastInput,
    success: Forecast.Forecast,
    error,
  }),
  Rpc.make("opportunity.metrics", {
    payload: Forecast.MetricsInput,
    success: Forecast.Metrics,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("opportunities.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link LeadRpcs}, over `Leads`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as CrmRpc from "@thomasfosterau/effect-biz/crm/Rpc";
 *
 * // Give it the lead service, a protocol, and an `Api.RequestContext` of your
 * // own that names the caller's principal.
 * export const Server = RpcServer.layer(CrmRpc.LeadRpcs).pipe(
 *   Layer.provide(CrmRpc.layerLeads),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(CrmRpc.LeadRpcs.requests.has("leads.lead.convert")); // true
 * ```
 */
export const layerLeads = LeadRpcs.toLayer({
  "leads.lead.create": (input) => Internal.withLeads((leads) => leads.create(input)),
  "leads.lead.get": ({ id }) => Internal.withLeads((leads) => leads.get(id)),
  "leads.lead.list": Internal.findLeads,
  "leads.lead.find-duplicates": ({ id }) =>
    Effect.map(
      Internal.withLeads((leads) => leads.findDuplicates(id)),
      ({ parties, leads }) => ({ parties: Array.map(parties, Internal.candidateOf), leads }),
    ),
  "leads.lead.update": (payload) =>
    Internal.withLeads((leads) => leads.update(payload.id, payload.input, payload.version)),
  "leads.lead.rescore": ({ id }) => Internal.withLeads((leads) => leads.rescore(id)),
  "leads.lead.assign": (payload) =>
    Internal.withLeads((leads) => leads.assign(payload.id, payload.owner, payload.version)),
  "leads.lead.unassign": (payload) =>
    Internal.withLeads((leads) => leads.unassign(payload.id, payload.version)),
  "leads.lead.set-status": (payload) =>
    Internal.withLeads((leads) => leads.setStatus(payload.id, payload.status, payload.version)),
  "leads.lead.disqualify": (payload) =>
    Internal.withLeads((leads) => leads.disqualify(payload.id, payload.reason, payload.version)),
  "leads.lead.convert": (payload) =>
    Internal.withLeads((leads) => leads.convert(payload.id, payload.input, payload.version)),
});

/** The handlers of {@link LeadFormRpcs}, over `Leads`. */
export const layerLeadForm = LeadFormRpcs.toLayer({
  "lead-forms.lead.capture": (input) => Internal.withLeads((leads) => leads.capture(input)),
});

/** The handlers of {@link MarketingRpcs}, over `Consents` and `Segments`. */
export const layerMarketing = MarketingRpcs.toLayer({
  "marketing.consent.for-party": (payload) =>
    Internal.withConsents((consents) => consents.forParty(payload.partyId)),
  "marketing.consent.granted": ({ partyIds, channel }) =>
    Internal.withConsents((consents) => consents.granted(partyIds, channel)),
  "marketing.consent.grant": (payload) =>
    Internal.withConsents((consents) => consents.grant(payload.partyId, payload.input)),
  "marketing.consent.import": (payload) =>
    Internal.withConsents((consents) => consents.importChanges(payload.partyId, payload.input)),
  "marketing.consent.unsubscribe": (payload) =>
    Internal.withConsents((consents) => consents.unsubscribe(payload.partyId, payload.input)),
  "marketing.segment.create": (input) =>
    Internal.withSegments((segments) => segments.create(input)),
  "marketing.segment.get": ({ id }) => Internal.withSegments((segments) => segments.get(id)),
  "marketing.segment.list": ({ query, page }) =>
    Internal.withSegments((segments) => segments.find(query, page)),
  "marketing.segment.update": (payload) =>
    Internal.withSegments((segments) =>
      segments.update(payload.id, payload.input, payload.version),
    ),
  "marketing.segment.add-members": (payload) =>
    Internal.withSegments((segments) =>
      segments.addMembers(payload.id, payload.partyIds, payload.version),
    ),
  "marketing.segment.remove-members": (payload) =>
    Internal.withSegments((segments) =>
      segments.removeMembers(payload.id, payload.partyIds, payload.version),
    ),
  "marketing.segment.archive": (payload) =>
    Internal.withSegments((segments) => segments.archive(payload.id, payload.version)),
  "marketing.segment.restore": (payload) =>
    Internal.withSegments((segments) => segments.restore(payload.id, payload.version)),
  "marketing.segment.evaluate": ({ id, options, page }) =>
    Internal.withSegments((segments) => segments.evaluate(id, options, page)),
  "marketing.segment.preview": ({ criteria, options, page }) =>
    Internal.withSegments((segments) => segments.preview(criteria, options, page)),
});

/** The handlers of {@link ActivityRpcs}, over `Activities` and `Timeline`. */
export const layerActivities = ActivityRpcs.toLayer({
  "activities.activity.log": (input) =>
    Internal.withActivities((activities) => activities.log(input)),
  "activities.activity.plan": (input) =>
    Internal.withActivities((activities) => activities.plan(input)),
  "activities.activity.get": ({ id }) =>
    Internal.withActivities((activities) => activities.get(id)),
  "activities.activity.list": Internal.findActivities,
  "activities.activity.update": (payload) =>
    Internal.withActivities((activities) =>
      activities.update(payload.id, payload.input, payload.version),
    ),
  "activities.activity.complete": (payload) =>
    Internal.withActivities((activities) =>
      activities.complete(payload.id, payload.input, payload.version),
    ),
  "activities.activity.cancel": (payload) =>
    Internal.withActivities((activities) => activities.cancel(payload.id, payload.version)),
  "activities.activity.reopen": (payload) =>
    Internal.withActivities((activities) => activities.reopen(payload.id, payload.version)),
  "activities.activity.archive": (payload) =>
    Internal.withActivities((activities) => activities.archive(payload.id, payload.version)),
  "activities.activity.restore": (payload) =>
    Internal.withActivities((activities) => activities.restore(payload.id, payload.version)),
  "activities.timeline.for-party": (payload) =>
    Internal.withTimeline((timeline) =>
      timeline.forParty(payload.partyId, payload.filter, payload.page),
    ),
});

/** The handlers of {@link OpportunityRpcs}, over `Pipelines` and `Opportunities`. */
export const layerOpportunities = OpportunityRpcs.toLayer({
  "opportunities.pipeline.create": (input) =>
    Internal.withPipelines((pipelines) => pipelines.create(input)),
  "opportunities.pipeline.get": ({ id }) =>
    Internal.withPipelines((pipelines) => pipelines.get(id)),
  "opportunities.pipeline.list": ({ query, page }) =>
    Internal.withPipelines((pipelines) => pipelines.find(query, page)),
  "opportunities.pipeline.update": (payload) =>
    Internal.withPipelines((pipelines) =>
      pipelines.update(payload.id, payload.input, payload.version),
    ),
  "opportunities.pipeline.archive": (payload) =>
    Internal.withPipelines((pipelines) => pipelines.archive(payload.id, payload.version)),
  "opportunities.pipeline.restore": (payload) =>
    Internal.withPipelines((pipelines) => pipelines.restore(payload.id, payload.version)),
  "opportunities.opportunity.create": (input) =>
    Internal.withOpportunities((opportunities) => opportunities.create(input)),
  "opportunities.opportunity.convert-lead": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.convertLead(payload.leadId, payload.input, payload.version),
    ),
  "opportunities.opportunity.get": ({ id }) =>
    Internal.withOpportunities((opportunities) => opportunities.get(id)),
  "opportunities.opportunity.list": Internal.findOpportunities,
  "opportunities.opportunity.find-rotting": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.findRotting(payload.pipelineId, payload.page),
    ),
  "opportunities.opportunity.update": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.update(payload.id, payload.input, payload.version),
    ),
  "opportunities.opportunity.move": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.move(payload.id, payload.input, payload.version),
    ),
  "opportunities.opportunity.win": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.win(payload.id, payload.input, payload.version),
    ),
  "opportunities.opportunity.lose": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.lose(payload.id, payload.input, payload.version),
    ),
  "opportunities.opportunity.reopen": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.reopen(payload.id, payload.version),
    ),
  "opportunities.opportunity.archive": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.archive(payload.id, payload.version),
    ),
  "opportunities.opportunity.restore": (payload) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.restore(payload.id, payload.version),
    ),
  "opportunities.opportunity.forecast": (input) =>
    Internal.withOpportunities((opportunities) => opportunities.forecast(input)),
  "opportunities.opportunity.metrics": (input) =>
    Internal.withOpportunities((opportunities) => opportunities.metrics(input)),
});
