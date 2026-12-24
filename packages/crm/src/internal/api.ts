/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Duplicate from "@thomasfosterau/effect-biz-party/Duplicate";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activities from "../Activities.js";
import * as Activity from "../Activity.js";
import * as Consent from "../Consent.js";
import * as Consents from "../Consents.js";
import * as Lead from "../Lead.js";
import * as Leads from "../Leads.js";
import * as Opportunities from "../Opportunities.js";
import * as Opportunity from "../Opportunity.js";
import * as Pipeline from "../Pipeline.js";
import * as Pipelines from "../Pipelines.js";
import * as Segment from "../Segment.js";
import * as Segments from "../Segments.js";
import * as Timeline from "../Timeline.js";

/** The page of a list with nothing to filter by. */
export const PageRequest = Schema.Struct({
  limit: Schema.optionalKey(Schema.Int),
  cursor: Schema.optionalKey(Page.Cursor),
});

export type PageRequest = typeof PageRequest.Type;

/** What a list of leads may be filtered and sorted by. */
export const ListLeads = Api.listRequest({
  filter: { companyId: Tenancy.CompanyId, source: Lead.Source, status: Lead.Status },
  range: { score: Lead.Score, lastEnquiryAt: Schema.DateTimeUtcFromString },
  sort: ["score", "lastEnquiryAt"],
});

/** The conditions of `LeadRepository.LeadQuery`. */
const LeadsHolding = Schema.Struct({
  email: Schema.optionalKey(Schema.String),
  phone: Schema.optionalKey(Schema.String),
  owner: Schema.optionalKey(Party.Account),
  party: Schema.optionalKey(Party.PartyId),
  isOpen: Schema.optionalKey(Schema.Boolean),
});

/** A list of leads, with every condition a caller can write down. */
export const SearchLeads = Schema.Struct({
  ...ListLeads.fields,
  holding: Schema.optionalKey(LeadsHolding),
});

export type SearchLeads = typeof SearchLeads.Type;

/** What a list of segments may be filtered and sorted by. */
export const ListSegments = Api.listRequest({
  filter: { name: Segment.Segment.fields.name },
  range: {},
  sort: ["name"],
});

/** What a list of activities may be filtered and sorted by. */
const ListActivities = Api.listRequest({
  filter: { type: Activity.ActivityType, status: Activity.Status },
  range: { at: Schema.DateTimeUtcFromString },
  sort: ["at"],
});

/** {@link ListActivities} as a JSON:API list asks for it: a resource's `type` is its own, so the filter is on `activityType`. */
export const ListActivitiesOverHttp = Api.listRequest({
  filter: { activityType: Activity.ActivityType, status: Activity.Status },
  range: { at: Schema.DateTimeUtcFromString },
  sort: ["at"],
});

const renamed = <A, B>({
  activityType,
  status,
}: {
  readonly activityType?: A;
  readonly status?: B;
}) => ({
  ...(activityType !== undefined && { type: activityType }),
  ...(status !== undefined && { status }),
});

/** A JSON:API list's query, with the filter on `activityType` on `type`. */
export const withActivityType = ({
  eq,
  in: among,
  ...query
}: (typeof ListActivitiesOverHttp.Type)["query"]): SearchActivities["query"] => ({
  ...query,
  ...(eq !== undefined && { eq: renamed(eq) }),
  ...(among !== undefined && { in: renamed(among) }),
});

/** The conditions of `ActivityRepository.ActivityQuery`, but the one reminders are raised by. */
const ActivitiesHolding = Schema.Struct({
  partyIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  assignee: Schema.optionalKey(Party.Account),
  relatedTo: Schema.optionalKey(TimelineSource.RecordRef),
  dueBefore: Schema.optionalKey(Schema.DateTimeUtcFromString),
});

/** A list of activities, with every condition a caller can write down. */
export const SearchActivities = Schema.Struct({
  ...ListActivities.fields,
  holding: Schema.optionalKey(ActivitiesHolding),
});

export type SearchActivities = typeof SearchActivities.Type;

/** What a list of pipelines may be filtered and sorted by. */
export const ListPipelines = Api.listRequest({
  filter: { companyId: Tenancy.CompanyId, name: Pipeline.Pipeline.fields.name },
  range: {},
  sort: ["name"],
});

/** What a list of opportunities may be filtered and sorted by. */
export const ListOpportunities = Api.listRequest({
  filter: {
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    pipelineId: Pipeline.PipelineId,
    stageId: Pipeline.StageId,
    status: Opportunity.Status,
  },
  range: {
    openedAt: Schema.DateTimeUtcFromString,
    lastActivityAt: Schema.DateTimeUtcFromString,
  },
  sort: ["openedAt", "lastActivityAt"],
});

/** The conditions of `OpportunityRepository.OpportunityQuery`, but the one `findRotting` uses. */
const OpportunitiesHolding = Schema.Struct({
  partyIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  owners: Schema.optionalKey(Schema.Array(Party.Account)),
  closing: Schema.optionalKey(
    Schema.Struct({
      from: Schema.optionalKey(CalendarDate.CalendarDate),
      to: Schema.optionalKey(CalendarDate.CalendarDate),
    }),
  ),
});

/** A list of opportunities, with every condition a caller can write down. */
export const SearchOpportunities = Schema.Struct({
  ...ListOpportunities.fields,
  holding: Schema.optionalKey(OpportunitiesHolding),
});

export type SearchOpportunities = typeof SearchOpportunities.Type;

/** A party a lead may be, and how likely that is. */
export const Candidate = Schema.Struct({ partyId: Party.PartyId, score: Schema.Finite });

export type Candidate = typeof Candidate.Type;

/** A candidate without the party itself, which `lead:read` does not show. */
export const candidateOf = ({ party, score }: Duplicate.Candidate): Candidate => ({
  partyId: party.id,
  score,
});

/** How a segment is evaluated: `Segments.EvaluateOptions`. */
export const EvaluateOptions = Schema.Struct({
  consent: Schema.optionalKey(Consent.Channel),
}) satisfies Schema.Codec<Segments.EvaluateOptions, unknown>;

/** Runs a call of the lead service as the caller. */
export const withLeads = <A, E extends BizError.BizError, R>(
  call: (leads: Leads.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Leads.Leads.use(call));

/** Runs a call of the consent service as the caller. */
export const withConsents = <A, E extends BizError.BizError, R>(
  call: (consents: Consents.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Consents.Consents.use(call));

/** Runs a call of the segment service as the caller. */
export const withSegments = <A, E extends BizError.BizError, R>(
  call: (segments: Segments.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Segments.Segments.use(call));

/** Runs a call of the activity service as the caller. */
export const withActivities = <A, E extends BizError.BizError, R>(
  call: (activities: Activities.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Activities.Activities.use(call));

/** Runs a call of the timeline service as the caller. */
export const withTimeline = <A, E extends BizError.BizError, R>(
  call: (timeline: Timeline.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Timeline.Timeline.use(call));

/** Runs a call of the pipeline service as the caller. */
export const withPipelines = <A, E extends BizError.BizError, R>(
  call: (pipelines: Pipelines.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Pipelines.Pipelines.use(call));

/** Runs a call of the opportunity service as the caller. */
export const withOpportunities = <A, E extends BizError.BizError, R>(
  call: (opportunities: Opportunities.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Opportunities.Opportunities.use(call));

/** Runs a list of leads. */
export const findLeads = ({ query, page, holding }: SearchLeads) =>
  withLeads((leads) => leads.find({ ...query, ...holding }, page));

/** Runs a list of activities. */
export const findActivities = ({ query, page, holding }: SearchActivities) =>
  withActivities((activities) => activities.find({ ...query, ...holding }, page));

/** Runs a list of opportunities. */
export const findOpportunities = ({ query, page, holding }: SearchOpportunities) =>
  withOpportunities((opportunities) => opportunities.find({ ...query, ...holding }, page));
