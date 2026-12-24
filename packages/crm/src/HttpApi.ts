/**
 * The CRM's services over JSON:API, a group for each part of it, so that a
 * host serves the parts it uses. {@link LeadFormGroup} is apart from
 * {@link LeadGroup}, so that a website's half of the OpenAPI document has
 * nothing that reads a lead.
 *
 * A URL ends up in access logs, so a search by what names or reaches a person
 * is a `POST …/search`, not a parameter of the list.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link leadHandlers} for an example.
 *
 * @module
 */

import * as Api from "@thomasfosterau/effect-biz/Api";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as JsonApi from "@thomasfosterau/effect-biz/JsonApi";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as PartiesHttpApi from "@thomasfosterau/effect-biz-party/HttpApi";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as Activities from "./Activities.js";
import * as Activity from "./Activity.js";
import * as Consent from "./Consent.js";
import type * as Consents from "./Consents.js";
import * as Forecast from "./Forecast.js";
import * as Internal from "./internal/api.js";
import * as Lead from "./Lead.js";
import type * as Leads from "./Leads.js";
import type * as Opportunities from "./Opportunities.js";
import * as Opportunity from "./Opportunity.js";
import * as Pipeline from "./Pipeline.js";
import type * as Pipelines from "./Pipelines.js";
import * as Segment from "./Segment.js";
import type * as Segments from "./Segments.js";
import * as Timeline from "./Timeline.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const { fields: leadFields } = Lead.Lead;

const LeadResource = Resource.make("leads", {
  id: Lead.LeadId,
  attributes: {
    ...Struct.omit(leadFields, ["id", "audit"]),
    companyId: leadFields.companyId.pipe(equality),
    source: Lead.Source.pipe(equality),
    status: Lead.Status.pipe(equality),
    score: Lead.Score.pipe(range),
    lastEnquiryAt: Schema.DateTimeUtcFromString.pipe(range),
  },
  meta: JsonApi.Meta,
});

const leadOf = (lead: Lead.Lead) => ({
  type: "leads" as const,
  id: lead.id,
  attributes: Struct.omit(lead, ["id", "audit"]),
  meta: JsonApi.metaOf(lead),
});

const ConsentResource = Resource.make("consents", {
  id: Consent.ConsentId,
  attributes: Struct.omit(Consent.Consent.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const consentOf = (consent: Consent.Consent) => ({
  type: "consents" as const,
  id: consent.id,
  attributes: Struct.omit(consent, ["id", "audit"]),
  meta: JsonApi.metaOf(consent),
});

const { fields: segmentFields } = Segment.Segment;

const SegmentResource = Resource.make("segments", {
  id: Segment.SegmentId,
  attributes: {
    ...Struct.omit(segmentFields, ["id", "audit"]),
    name: segmentFields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const segmentOf = (segment: Segment.Segment) => ({
  type: "segments" as const,
  id: segment.id,
  attributes: Struct.omit(segment, ["id", "audit"]),
  meta: JsonApi.metaOf(segment),
});

const ActivityResource = Resource.make("activities", {
  id: Activity.ActivityId,
  attributes: {
    ...Struct.omit(Activity.Activity.fields, ["id", "audit", "type"]),
    /** `Activity.type`: JSON:API keeps that name for its own. */
    activityType: Activity.ActivityType.pipe(equality),
    status: Activity.Status.pipe(equality),
    at: Schema.DateTimeUtcFromString.pipe(range),
  },
  meta: JsonApi.Meta,
});

const activityOf = (activity: Activity.Activity) => ({
  type: "activities" as const,
  id: activity.id,
  attributes: {
    ...Struct.omit(activity, ["id", "audit", "type"]),
    activityType: activity.type,
  },
  meta: JsonApi.metaOf(activity),
});

const EntryResource = Resource.make("timeline-entries", {
  /** The source's name and the entry's id there, which alone another source may use too. */
  id: Schema.String,
  attributes: {
    ...Struct.omit(Timeline.Entry.fields, ["id", "type"]),
    /** `Timeline.Entry.type`. */
    entryType: TimelineSource.EntryType,
    /** The entry's id in its source. */
    entryId: Timeline.Entry.fields.id,
  },
});

const entryOf = (entry: Timeline.Entry) => ({
  type: "timeline-entries" as const,
  id: `${entry.source}:${entry.id}`,
  attributes: {
    ...Struct.omit(entry, ["id", "type"]),
    entryType: entry.type,
    entryId: entry.id,
  },
});

const { fields: pipelineFields } = Pipeline.Pipeline;

const PipelineResource = Resource.make("pipelines", {
  id: Pipeline.PipelineId,
  attributes: {
    ...Struct.omit(pipelineFields, ["id", "audit"]),
    companyId: pipelineFields.companyId.pipe(equality),
    name: pipelineFields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const pipelineOf = (pipeline: Pipeline.Pipeline) => ({
  type: "pipelines" as const,
  id: pipeline.id,
  attributes: Struct.omit(pipeline, ["id", "audit"]),
  meta: JsonApi.metaOf(pipeline),
});

const { fields: opportunityFields } = Opportunity.Opportunity;

const OpportunityResource = Resource.make("opportunities", {
  id: Opportunity.OpportunityId,
  attributes: {
    ...Struct.omit(opportunityFields, ["id", "audit"]),
    companyId: opportunityFields.companyId.pipe(equality),
    partyId: opportunityFields.partyId.pipe(equality),
    pipelineId: opportunityFields.pipelineId.pipe(equality),
    stageId: opportunityFields.stageId.pipe(equality),
    status: Opportunity.Status.pipe(equality),
    openedAt: Schema.DateTimeUtcFromString.pipe(range),
    lastActivityAt: Schema.DateTimeUtcFromString.pipe(range),
  },
  meta: JsonApi.Meta,
});

const opportunityOf = (opportunity: Opportunity.Opportunity) => ({
  type: "opportunities" as const,
  id: opportunity.id,
  attributes: Struct.omit(opportunity, ["id", "audit"]),
  meta: JsonApi.metaOf(opportunity),
});

/**
 * What an action answers with, named so that the OpenAPI document describes it
 * once. An endpoint serves a list of responses as they are given, and would
 * annotate a single one, which gives each endpoint a copy.
 */
const responseOf = <Document extends Schema.Top>(identifier: string, document: Document) =>
  [MediaType.asJsonApi(document.annotate({ identifier }), 200)] as const;

const LeadDocument = responseOf("LeadDocument", LeadResource.document());
const SegmentDocument = responseOf("SegmentDocument", SegmentResource.document());
const ActivityDocument = responseOf("ActivityDocument", ActivityResource.document());
const PipelineDocument = responseOf("PipelineDocument", PipelineResource.document());
const OpportunityDocument = responseOf("OpportunityDocument", OpportunityResource.document());

/** An action's payload: its input, in the document's `meta`. */
const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

/** The payload that creates a resource, with a command's input as its attributes. */
const createPayload = <const Type extends string, Input extends Schema.Top>(
  type: Type,
  attributes: Input,
) => Schema.Struct({ data: Schema.Struct({ type: Schema.Literal(type), attributes }) });

/** The payload that updates a resource, with the version it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What a search answers with beside its page: a `POST` has no link to the next one. */
const SearchMeta = Schema.Struct({ nextCursor: Schema.OptionFromNullOr(Page.Cursor) });

const { archivedState } = JsonApi.listParameters;

/** The account a list names, both halves of it or neither. */
const ownerParameters = {
  ownerType: Schema.optionalKey(Party.Account.fields.type),
  ownerId: Schema.optionalKey(Party.Account.fields.id),
};

const leadsQuery = JsonApiQuery.schema(LeadResource, {
  filter: true,
  sort: ["score", "lastEnquiryAt"],
  page: JsonApi.page,
  parameters: { archivedState, ...ownerParameters, partyId: Schema.optionalKey(Party.PartyId) },
});

const segmentsQuery = JsonApiQuery.schema(SegmentResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const segmentPartiesQuery = JsonApiQuery.schema(PartiesHttpApi.PartyResource, {
  page: JsonApi.page,
  parameters: { consent: Schema.optionalKey(Consent.Channel) },
});

const activitiesQuery = JsonApiQuery.schema(ActivityResource, {
  filter: true,
  sort: ["at"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    partyId: Schema.optionalKey(Party.PartyId),
    assigneeType: Schema.optionalKey(Party.Account.fields.type),
    assigneeId: Schema.optionalKey(Party.Account.fields.id),
    relatedType: Schema.optionalKey(TimelineSource.RecordRef.fields.type),
    relatedId: Schema.optionalKey(TimelineSource.RecordRef.fields.id),
    relatedSystem: TimelineSource.RecordRef.fields.system,
    dueBefore: Schema.optionalKey(Schema.DateTimeUtcFromString),
  },
});

const timelineQuery = JsonApiQuery.schema(EntryResource, {
  page: JsonApi.page,
  parameters: { entryType: Schema.optionalKey(TimelineSource.EntryType) },
});

const pipelinesQuery = JsonApiQuery.schema(PipelineResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState },
});

const opportunitiesQuery = JsonApiQuery.schema(OpportunityResource, {
  filter: true,
  sort: ["openedAt", "lastActivityAt"],
  page: JsonApi.page,
  parameters: {
    archivedState,
    ...ownerParameters,
    closingFrom: Schema.optionalKey(CalendarDate.CalendarDate),
    closingTo: Schema.optionalKey(CalendarDate.CalendarDate),
  },
});

const rottingQuery = JsonApiQuery.schema(OpportunityResource, { page: JsonApi.page });

/** What entering something new is refused with. */
const createErrors = [JsonApi.ValidationError, JsonApi.ConcurrencyConflict] as const;

/** What a command on something stored is refused with. */
const commandErrors = [JsonApi.NotFound, ...createErrors, JsonApi.InvalidTransition] as const;

/** What a command with rules of its own is refused with. */
const ruleErrors = [...commandErrors, JsonApi.BusinessRuleViolation] as const;

/** What a list of something else's is refused with. */
const listErrors = [JsonApi.NotFound, JsonApi.InvalidQuery] as const;

/** Every command and query of `Leads`, but `capture`, which is a visitor's. */
export const LeadGroup = Group.make("leads")
  .add(
    Endpoint.create(LeadResource, {
      identifier: "lead.create",
      payload: createPayload("leads", Lead.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.get(LeadResource, {
      identifier: "lead.get",
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.list(LeadResource, {
      identifier: "lead.list",
      query: leadsQuery,
      error: listErrors,
    }),
    Endpoint.collectionAction(LeadResource, "lead.search", {
      path: "/leads/search",
      payload: Schema.Struct({ meta: Internal.SearchLeads }),
      success: LeadResource.collection({ meta: SearchMeta }),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.action(LeadResource, "lead.find-duplicates", {
      path: "/leads/:id/find-duplicates",
      success: LeadResource.collection({
        meta: Schema.Struct({ parties: Schema.Array(Internal.Candidate) }),
      }),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.update(LeadResource, {
      identifier: "lead.update",
      payload: updatePayload("leads", Lead.LeadId, Lead.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(LeadResource, "lead.rescore", {
      path: "/leads/:id/rescore",
      success: LeadDocument,
      error: ruleErrors,
    }),
    Endpoint.action(LeadResource, "lead.assign", {
      path: "/leads/:id/assign",
      payload: actionPayload({ owner: Party.Account, version }),
      success: LeadDocument,
      error: commandErrors,
    }),
    Endpoint.action(LeadResource, "lead.unassign", {
      path: "/leads/:id/unassign",
      payload: JsonApi.VersionPayload,
      success: LeadDocument,
      error: commandErrors,
    }),
    Endpoint.action(LeadResource, "lead.set-status", {
      path: "/leads/:id/set-status",
      payload: actionPayload({ status: Lead.OpenStatus, version }),
      success: LeadDocument,
      error: commandErrors,
    }),
    Endpoint.action(LeadResource, "lead.disqualify", {
      path: "/leads/:id/disqualify",
      payload: actionPayload({ reason: Lead.DisqualifiedReason, version }),
      success: LeadDocument,
      error: commandErrors,
    }),
    Endpoint.action(LeadResource, "lead.convert", {
      path: "/leads/:id/convert",
      payload: actionPayload({ ...Lead.ConvertInput.fields, version }),
      idempotency: true,
      success: LeadDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** What a website's form calls. It answers `204`, so a visitor never learns whether they are known. */
export const LeadFormGroup = Group.make("lead-forms")
  .add(
    Endpoint.collectionAction(LeadResource, "lead.capture", {
      path: "/leads/capture",
      payload: actionPayload(Lead.CaptureInput.fields),
      success: HttpApiSchema.NoContent,
      error: createErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Consents` and `Segments`. */
export const MarketingGroup = Group.make("marketing")
  .add(
    Endpoint.list(ConsentResource, {
      identifier: "consent.for-party",
      path: "/parties/:id/consents",
      params: { id: Party.PartyId },
      error: JsonApi.NotFound,
    }),
    Endpoint.collectionAction(ConsentResource, "consent.granted", {
      path: "/consents/granted",
      payload: actionPayload({
        partyIds: Schema.Array(Party.PartyId),
        channel: Consent.Channel,
      }),
      success: actionPayload({ partyIds: Schema.Array(Party.PartyId) }),
    }),
    Endpoint.collectionAction(ConsentResource, "consent.grant", {
      path: "/parties/:id/grant-consent",
      params: { id: Party.PartyId },
      payload: actionPayload(Consent.GrantInput.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(ConsentResource, "consent.unsubscribe", {
      path: "/parties/:id/unsubscribe",
      params: { id: Party.PartyId },
      payload: actionPayload(Consent.UnsubscribeInput.fields),
      success: ConsentResource.collection(),
      error: commandErrors,
    }),
    Endpoint.create(SegmentResource, {
      identifier: "segment.create",
      payload: createPayload("segments", Segment.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.get(SegmentResource, { identifier: "segment.get", error: JsonApi.NotFound }),
    Endpoint.list(SegmentResource, {
      identifier: "segment.list",
      query: segmentsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(SegmentResource, {
      identifier: "segment.update",
      payload: updatePayload("segments", Segment.SegmentId, Segment.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(SegmentResource, "segment.add-members", {
      path: "/segments/:id/add-members",
      payload: actionPayload({ partyIds: Segment.Members, version }),
      success: SegmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(SegmentResource, "segment.remove-members", {
      path: "/segments/:id/remove-members",
      payload: actionPayload({ partyIds: Segment.Members, version }),
      success: SegmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(SegmentResource, "segment.archive", {
      path: "/segments/:id/archive",
      payload: JsonApi.VersionPayload,
      success: SegmentDocument,
      error: commandErrors,
    }),
    Endpoint.action(SegmentResource, "segment.restore", {
      path: "/segments/:id/restore",
      payload: JsonApi.VersionPayload,
      success: SegmentDocument,
      error: commandErrors,
    }),
    Endpoint.list(PartiesHttpApi.PartyResource, {
      identifier: "segment.evaluate",
      path: "/segments/:id/parties",
      params: { id: Segment.SegmentId },
      query: segmentPartiesQuery,
      error: listErrors,
    }),
    Endpoint.collectionAction(PartiesHttpApi.PartyResource, "segment.preview", {
      path: "/segments/preview",
      payload: actionPayload({
        criteria: Segment.Criteria,
        options: Schema.optionalKey(Internal.EvaluateOptions),
        page: Schema.optionalKey(Internal.PageRequest),
      }),
      success: PartiesHttpApi.PartyResource.collection({ meta: SearchMeta }),
      error: JsonApi.ValidationError,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** `Activity.UpdateInput`, with the type under the name its resource gives it. */
const ActivityAttributes = Schema.Struct({
  ...Struct.omit(Activity.UpdateInput.fields, ["type"]),
  activityType: Schema.optionalKey(Activity.ActivityType),
});

/**
 * Every command and query of `Activities` and `Timeline`, but
 * `raiseReminders`, which the host runs on a schedule.
 */
export const ActivityGroup = Group.make("activities")
  .add(
    Endpoint.collectionAction(ActivityResource, "activity.log", {
      path: "/activities/log",
      payload: actionPayload(Activity.LogInput.fields),
      idempotency: true,
      success: ActivityDocument,
      error: [JsonApi.NotFound, ...createErrors],
    }),
    Endpoint.collectionAction(ActivityResource, "activity.plan", {
      path: "/activities/plan",
      payload: actionPayload(Activity.PlanInput.fields),
      idempotency: true,
      success: ActivityDocument,
      error: [JsonApi.NotFound, ...createErrors],
    }),
    Endpoint.get(ActivityResource, { identifier: "activity.get", error: JsonApi.NotFound }),
    Endpoint.list(ActivityResource, {
      identifier: "activity.list",
      query: activitiesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ActivityResource, {
      identifier: "activity.update",
      payload: updatePayload("activities", Activity.ActivityId, ActivityAttributes),
      error: ruleErrors,
    }),
    Endpoint.action(ActivityResource, "activity.complete", {
      path: "/activities/:id/complete",
      payload: actionPayload({ ...Activity.CompleteInput.fields, version }),
      success: ActivityDocument,
      error: commandErrors,
    }),
    Endpoint.action(ActivityResource, "activity.cancel", {
      path: "/activities/:id/cancel",
      payload: JsonApi.VersionPayload,
      success: ActivityDocument,
      error: commandErrors,
    }),
    Endpoint.action(ActivityResource, "activity.reopen", {
      path: "/activities/:id/reopen",
      payload: JsonApi.VersionPayload,
      success: ActivityDocument,
      error: commandErrors,
    }),
    Endpoint.action(ActivityResource, "activity.archive", {
      path: "/activities/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ActivityDocument,
      error: commandErrors,
    }),
    Endpoint.action(ActivityResource, "activity.restore", {
      path: "/activities/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ActivityDocument,
      error: commandErrors,
    }),
    Endpoint.list(EntryResource, {
      identifier: "timeline.for-party",
      path: "/parties/:id/timeline",
      params: { id: Party.PartyId },
      query: timelineQuery,
      error: listErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `Pipelines` and `Opportunities`. */
export const OpportunityGroup = Group.make("opportunities")
  .add(
    Endpoint.create(PipelineResource, {
      identifier: "pipeline.create",
      payload: createPayload("pipelines", Pipeline.CreateInput),
      idempotency: true,
      error: createErrors,
    }),
    Endpoint.get(PipelineResource, { identifier: "pipeline.get", error: JsonApi.NotFound }),
    Endpoint.list(PipelineResource, {
      identifier: "pipeline.list",
      query: pipelinesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(PipelineResource, {
      identifier: "pipeline.update",
      payload: updatePayload("pipelines", Pipeline.PipelineId, Pipeline.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(PipelineResource, "pipeline.archive", {
      path: "/pipelines/:id/archive",
      payload: JsonApi.VersionPayload,
      success: PipelineDocument,
      error: commandErrors,
    }),
    Endpoint.action(PipelineResource, "pipeline.restore", {
      path: "/pipelines/:id/restore",
      payload: JsonApi.VersionPayload,
      success: PipelineDocument,
      error: commandErrors,
    }),
    Endpoint.create(OpportunityResource, {
      identifier: "opportunity.create",
      payload: createPayload("opportunities", Opportunity.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(OpportunityResource, "opportunity.convert-lead", {
      path: "/leads/:id/convert-to-opportunity",
      params: { id: Lead.LeadId },
      payload: actionPayload({ ...Opportunity.ConvertInput.fields, version }),
      idempotency: true,
      success: OpportunityDocument,
      error: ruleErrors,
    }),
    Endpoint.get(OpportunityResource, {
      identifier: "opportunity.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(OpportunityResource, {
      identifier: "opportunity.list",
      query: opportunitiesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(OpportunityResource, "opportunity.search", {
      path: "/opportunities/search",
      payload: Schema.Struct({ meta: Internal.SearchOpportunities }),
      success: OpportunityResource.collection({ meta: SearchMeta }),
      error: JsonApi.ValidationError,
    }),
    Endpoint.list(OpportunityResource, {
      identifier: "opportunity.find-rotting",
      path: "/pipelines/:id/rotting-opportunities",
      params: { id: Pipeline.PipelineId },
      query: rottingQuery,
      error: listErrors,
    }),
    Endpoint.update(OpportunityResource, {
      identifier: "opportunity.update",
      payload: updatePayload("opportunities", Opportunity.OpportunityId, Opportunity.UpdateInput),
      error: ruleErrors,
    }),
    Endpoint.action(OpportunityResource, "opportunity.move", {
      path: "/opportunities/:id/move",
      payload: actionPayload({ ...Opportunity.MoveInput.fields, version }),
      success: OpportunityDocument,
      error: ruleErrors,
    }),
    Endpoint.action(OpportunityResource, "opportunity.win", {
      path: "/opportunities/:id/win",
      payload: actionPayload({ ...Opportunity.CloseInput.fields, version }),
      success: OpportunityDocument,
      error: commandErrors,
    }),
    Endpoint.action(OpportunityResource, "opportunity.lose", {
      path: "/opportunities/:id/lose",
      payload: actionPayload({ ...Opportunity.CloseInput.fields, version }),
      success: OpportunityDocument,
      error: commandErrors,
    }),
    Endpoint.action(OpportunityResource, "opportunity.reopen", {
      path: "/opportunities/:id/reopen",
      payload: JsonApi.VersionPayload,
      success: OpportunityDocument,
      error: commandErrors,
    }),
    Endpoint.action(OpportunityResource, "opportunity.archive", {
      path: "/opportunities/:id/archive",
      payload: JsonApi.VersionPayload,
      success: OpportunityDocument,
      error: commandErrors,
    }),
    Endpoint.action(OpportunityResource, "opportunity.restore", {
      path: "/opportunities/:id/restore",
      payload: JsonApi.VersionPayload,
      success: OpportunityDocument,
      error: commandErrors,
    }),
    Endpoint.collectionAction(OpportunityResource, "opportunity.forecast", {
      path: "/opportunities/forecast",
      payload: actionPayload(Forecast.ForecastInput.fields),
      success: actionPayload(Forecast.Forecast.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
    Endpoint.collectionAction(OpportunityResource, "opportunity.metrics", {
      path: "/opportunities/metrics",
      payload: actionPayload(Forecast.MetricsInput.fields),
      success: actionPayload(Forecast.Metrics.fields),
      error: [JsonApi.NotFound, JsonApi.ValidationError],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** A handler for every endpoint of a group, with the services they need beside the request. */
type HandlersOf<Group extends HttpApiGroup.Constraint, R> = {
  readonly [
    Name in HttpApiGroup.Endpoints<Group>["identifier"]
  ]: HttpApiEndpoint.HandlerWithIdentifier<
    HttpApiGroup.Endpoints<Group>,
    Name,
    HttpApiEndpoint.MiddlewareError<
      HttpApiEndpoint.WithIdentifier<HttpApiGroup.Endpoints<Group>, Name>
    >,
    R
  >;
};

/** A page's resources as a collection document, with its links. */
const collectionOf = <A, R extends Parameters<typeof Handlers.collection>[0][number]>(
  page: Page.Page<A>,
  resourceOf: (item: A) => R,
  path: string,
  query: ReadonlyArray<JsonApiQuery.Pair>,
) =>
  Handlers.collection(Arr.map(page.items, resourceOf), {
    links: JsonApi.pageLinks(path, page, query),
  });

/** The page a list asks for. */
const pageOf = ({
  page: { size, cursor } = {},
}: {
  readonly page?: { readonly cursor?: Page.Cursor; readonly size?: number };
}): Internal.PageRequest => ({
  ...(size !== undefined && { limit: size }),
  ...(cursor !== undefined && { cursor }),
});

/** What two parameters that mean something only together name, or a refusal of the one missing. */
const both = <First extends string, Second extends string>(
  query: { readonly [K in First | Second]?: string },
  [first, second]: readonly [type: First, id: Second],
): Effect.Effect<Option.Option<Party.Account>, BizError.ValidationError> =>
  Option.match(Option.fromUndefinedOr(query[first]), {
    onNone: () =>
      query[second] === undefined
        ? Effect.succeedNone
        : Effect.fail(BizError.invalid([first], `Give ${first} with ${second}`)),
    onSome: (type) =>
      Option.match(Option.fromUndefinedOr(query[second]), {
        onNone: () => Effect.fail(BizError.invalid([second], `Give ${second} with ${first}`)),
        onSome: (id) => Effect.succeedSome({ type, id }),
      }),
  });

/** Runs an update, unless its document is of another resource than its address. */
const updateOf = <Id extends string, A, E, R>(
  params: { readonly id: Id },
  data: { readonly id: Id },
  update: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BizError.ValidationError, R> =>
  data.id === params.id
    ? update
    : Effect.fail(BizError.invalid(["id"], "Not the id of the resource at this address"));

const leadDocument = Effect.map((lead: Lead.Lead) => Handlers.data(leadOf(lead)));
const segmentDocument = Effect.map((segment: Segment.Segment) => Handlers.data(segmentOf(segment)));
const activityDocument = Effect.map((activity: Activity.Activity) =>
  Handlers.data(activityOf(activity)),
);
const pipelineDocument = Effect.map((pipeline: Pipeline.Pipeline) =>
  Handlers.data(pipelineOf(pipeline)),
);
const opportunityDocument = Effect.map((opportunity: Opportunity.Opportunity) =>
  Handlers.data(opportunityOf(opportunity)),
);

/**
 * The handlers of {@link LeadGroup}, over `Leads`. The host implements the
 * group in its own API with them, as it does each group here with its own.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as CrmHttpApi from "@thomasfosterau/effect-biz-crm/HttpApi";
 *
 * // The host's API: its other groups, then the parts of the CRM it uses.
 * const HostApi = HttpApi.make("host")
 *   .add(CrmHttpApi.LeadGroup)
 *   .add(CrmHttpApi.LeadFormGroup);
 *
 * // Give them the lead service with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const LeadsLive = HttpApiBuilder.group(HostApi, "leads", (handlers) =>
 *   handlers.handleAll(CrmHttpApi.leadHandlers),
 * );
 * export const LeadFormsLive = HttpApiBuilder.group(HostApi, "lead-forms", (handlers) =>
 *   handlers.handleAll(CrmHttpApi.leadFormHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/leads/{id}/convert"]?.post?.operationId); // "leads.lead.convert"
 * ```
 */
export const leadHandlers: HandlersOf<typeof LeadGroup, Leads.Leads | Api.CallerServices> = {
  "lead.create": ({ payload }) =>
    Internal.withLeads((leads) => leads.create(payload.data.attributes)).pipe(leadDocument),
  "lead.get": ({ params }) =>
    Internal.withLeads((leads) => leads.get(params.id)).pipe(leadDocument),
  "lead.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListLeads, query);
      const owner = yield* both(query, ["ownerType", "ownerId"]);
      const page = yield* Internal.findLeads({
        ...request,
        holding: {
          ...(Option.isSome(owner) && { owner: owner.value }),
          ...(query.partyId !== undefined && { party: query.partyId }),
        },
      });
      return collectionOf(page, leadOf, "/leads", JsonApiQuery.canonicalPairs(leadsQuery)(query));
    }),
  "lead.search": ({ payload }) =>
    Effect.map(Internal.findLeads(payload.meta), ({ items, nextCursor }) =>
      Handlers.collection(Arr.map(items, leadOf), { meta: { nextCursor } }),
    ),
  "lead.find-duplicates": ({ params }) =>
    Effect.map(
      Internal.withLeads((leads) => leads.findDuplicates(params.id)),
      (found) => {
        const parties = Arr.map(found.parties, Internal.candidateOf);
        return Handlers.collection(Arr.map(found.leads, leadOf), { meta: { parties } });
      },
    ),
  "lead.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withLeads((leads) => leads.update(params.id, data.attributes, data.meta.version)),
    ).pipe(leadDocument),
  "lead.rescore": ({ params }) =>
    Internal.withLeads((leads) => leads.rescore(params.id)).pipe(leadDocument),
  "lead.assign": ({ params, payload: { meta } }) =>
    Internal.withLeads((leads) => leads.assign(params.id, meta.owner, meta.version)).pipe(
      leadDocument,
    ),
  "lead.unassign": ({ params, payload: { meta } }) =>
    Internal.withLeads((leads) => leads.unassign(params.id, meta.version)).pipe(leadDocument),
  "lead.set-status": ({ params, payload: { meta } }) =>
    Internal.withLeads((leads) => leads.setStatus(params.id, meta.status, meta.version)).pipe(
      leadDocument,
    ),
  "lead.disqualify": ({ params, payload: { meta } }) =>
    Internal.withLeads((leads) => leads.disqualify(params.id, meta.reason, meta.version)).pipe(
      leadDocument,
    ),
  "lead.convert": ({ params, payload: { meta } }) =>
    Internal.withLeads((leads) =>
      leads.convert(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(leadDocument),
};

/** The handler of {@link LeadFormGroup}, over `Leads`. */
export const leadFormHandlers: HandlersOf<typeof LeadFormGroup, Leads.Leads | Api.CallerServices> =
  {
    "lead.capture": ({ payload }) => Internal.withLeads((leads) => leads.capture(payload.meta)),
  };

/** The handlers of {@link MarketingGroup}, over `Consents` and `Segments`. */
export const marketingHandlers: HandlersOf<
  typeof MarketingGroup,
  Consents.Consents | Segments.Segments | Api.CallerServices
> = {
  "consent.for-party": ({ params }) =>
    Effect.map(
      Internal.withConsents((consents) => consents.forParty(params.id)),
      (found) => Handlers.collection(Arr.map(found, consentOf)),
    ),
  "consent.granted": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withConsents((consents) => consents.granted(meta.partyIds, meta.channel)),
      (partyIds) => ({ meta: { partyIds } }),
    ),
  "consent.grant": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withConsents((consents) => consents.grant(params.id, meta)),
      (consent) => Handlers.data(consentOf(consent)),
    ),
  "consent.unsubscribe": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withConsents((consents) => consents.unsubscribe(params.id, meta)),
      (changed) => Handlers.collection(Arr.map(changed, consentOf)),
    ),
  "segment.create": ({ payload }) =>
    Internal.withSegments((segments) => segments.create(payload.data.attributes)).pipe(
      segmentDocument,
    ),
  "segment.get": ({ params }) =>
    Internal.withSegments((segments) => segments.get(params.id)).pipe(segmentDocument),
  "segment.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListSegments, query);
      const page = yield* Internal.withSegments((segments) =>
        segments.find(request.query, request.page),
      );
      return collectionOf(
        page,
        segmentOf,
        "/segments",
        JsonApiQuery.canonicalPairs(segmentsQuery)(query),
      );
    }),
  "segment.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withSegments((segments) =>
        segments.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(segmentDocument),
  "segment.add-members": ({ params, payload: { meta } }) =>
    Internal.withSegments((segments) =>
      segments.addMembers(params.id, meta.partyIds, meta.version),
    ).pipe(segmentDocument),
  "segment.remove-members": ({ params, payload: { meta } }) =>
    Internal.withSegments((segments) =>
      segments.removeMembers(params.id, meta.partyIds, meta.version),
    ).pipe(segmentDocument),
  "segment.archive": ({ params, payload: { meta } }) =>
    Internal.withSegments((segments) => segments.archive(params.id, meta.version)).pipe(
      segmentDocument,
    ),
  "segment.restore": ({ params, payload: { meta } }) =>
    Internal.withSegments((segments) => segments.restore(params.id, meta.version)).pipe(
      segmentDocument,
    ),
  "segment.evaluate": ({ params, query }) =>
    Effect.map(
      Internal.withSegments((segments) =>
        segments.evaluate(params.id, Struct.pick(query, ["consent"]), pageOf(query)),
      ),
      (page) =>
        collectionOf(
          page,
          PartiesHttpApi.partyOf,
          `/segments/${params.id}/parties`,
          JsonApiQuery.canonicalPairs(segmentPartiesQuery)(query),
        ),
    ),
  "segment.preview": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withSegments((segments) => segments.preview(meta.criteria, meta.options, meta.page)),
      ({ items, nextCursor }) =>
        Handlers.collection(Arr.map(items, PartiesHttpApi.partyOf), { meta: { nextCursor } }),
    ),
};

/** The handlers of {@link ActivityGroup}, over `Activities` and `Timeline`. */
export const activityHandlers: HandlersOf<
  typeof ActivityGroup,
  Activities.Activities | Timeline.Timeline | Api.CallerServices
> = {
  "activity.log": ({ payload }) =>
    Internal.withActivities((activities) => activities.log(payload.meta)).pipe(activityDocument),
  "activity.plan": ({ payload }) =>
    Internal.withActivities((activities) => activities.plan(payload.meta)).pipe(activityDocument),
  "activity.get": ({ params }) =>
    Internal.withActivities((activities) => activities.get(params.id)).pipe(activityDocument),
  "activity.list": ({ query }) =>
    Effect.gen(function* () {
      const { partyId, dueBefore, relatedSystem } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListActivitiesOverHttp, query);
      const assignee = yield* both(query, ["assigneeType", "assigneeId"]);
      const record = yield* both(query, ["relatedType", "relatedId"]);
      const page = yield* Internal.findActivities({
        query: Internal.withActivityType(request.query),
        page: request.page,
        holding: {
          ...(partyId !== undefined && { partyIds: [partyId] }),
          ...(Option.isSome(assignee) && { assignee: assignee.value }),
          ...(Option.isSome(record) && {
            relatedTo: {
              ...record.value,
              ...(relatedSystem !== undefined && { system: relatedSystem }),
            },
          }),
          ...(dueBefore !== undefined && { dueBefore }),
        },
      });
      return collectionOf(
        page,
        activityOf,
        "/activities",
        JsonApiQuery.canonicalPairs(activitiesQuery)(query),
      );
    }),
  "activity.update": ({ params, payload: { data } }) => {
    const { activityType, ...rest } = data.attributes;
    const input = { ...rest, ...(activityType !== undefined && { type: activityType }) };
    return updateOf(
      params,
      data,
      Internal.withActivities((activities) =>
        activities.update(params.id, input, data.meta.version),
      ),
    ).pipe(activityDocument);
  },
  "activity.complete": ({ params, payload: { meta } }) =>
    Internal.withActivities((activities) =>
      activities.complete(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(activityDocument),
  "activity.cancel": ({ params, payload: { meta } }) =>
    Internal.withActivities((activities) => activities.cancel(params.id, meta.version)).pipe(
      activityDocument,
    ),
  "activity.reopen": ({ params, payload: { meta } }) =>
    Internal.withActivities((activities) => activities.reopen(params.id, meta.version)).pipe(
      activityDocument,
    ),
  "activity.archive": ({ params, payload: { meta } }) =>
    Internal.withActivities((activities) => activities.archive(params.id, meta.version)).pipe(
      activityDocument,
    ),
  "activity.restore": ({ params, payload: { meta } }) =>
    Internal.withActivities((activities) => activities.restore(params.id, meta.version)).pipe(
      activityDocument,
    ),
  "timeline.for-party": ({ params, query }) =>
    Effect.map(
      Internal.withTimeline((timeline) =>
        timeline.forParty(
          params.id,
          query.entryType === undefined ? {} : { types: [query.entryType] },
          pageOf(query),
        ),
      ),
      (page) =>
        collectionOf(
          page,
          entryOf,
          `/parties/${params.id}/timeline`,
          JsonApiQuery.canonicalPairs(timelineQuery)(query),
        ),
    ),
};

/** The handlers of {@link OpportunityGroup}, over `Pipelines` and `Opportunities`. */
export const opportunityHandlers: HandlersOf<
  typeof OpportunityGroup,
  Pipelines.Pipelines | Opportunities.Opportunities | Api.CallerServices
> = {
  "pipeline.create": ({ payload }) =>
    Internal.withPipelines((pipelines) => pipelines.create(payload.data.attributes)).pipe(
      pipelineDocument,
    ),
  "pipeline.get": ({ params }) =>
    Internal.withPipelines((pipelines) => pipelines.get(params.id)).pipe(pipelineDocument),
  "pipeline.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPipelines, query);
      const page = yield* Internal.withPipelines((pipelines) =>
        pipelines.find(request.query, request.page),
      );
      return collectionOf(
        page,
        pipelineOf,
        "/pipelines",
        JsonApiQuery.canonicalPairs(pipelinesQuery)(query),
      );
    }),
  "pipeline.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withPipelines((pipelines) =>
        pipelines.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(pipelineDocument),
  "pipeline.archive": ({ params, payload: { meta } }) =>
    Internal.withPipelines((pipelines) => pipelines.archive(params.id, meta.version)).pipe(
      pipelineDocument,
    ),
  "pipeline.restore": ({ params, payload: { meta } }) =>
    Internal.withPipelines((pipelines) => pipelines.restore(params.id, meta.version)).pipe(
      pipelineDocument,
    ),
  "opportunity.create": ({ payload }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.create(payload.data.attributes),
    ).pipe(opportunityDocument),
  "opportunity.convert-lead": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      Effect.map(
        opportunities.convertLead(params.id, Struct.omit(meta, ["version"]), meta.version),
        ({ opportunity }) => opportunity,
      ),
    ).pipe(opportunityDocument),
  "opportunity.get": ({ params }) =>
    Internal.withOpportunities((opportunities) => opportunities.get(params.id)).pipe(
      opportunityDocument,
    ),
  "opportunity.list": ({ query }) =>
    Effect.gen(function* () {
      const { closingFrom: from, closingTo: to } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListOpportunities, query);
      const owner = yield* both(query, ["ownerType", "ownerId"]);
      const page = yield* Internal.findOpportunities({
        ...request,
        holding: {
          ...(Option.isSome(owner) && { owners: [owner.value] }),
          ...((from !== undefined || to !== undefined) && {
            closing: { ...(from !== undefined && { from }), ...(to !== undefined && { to }) },
          }),
        },
      });
      return collectionOf(
        page,
        opportunityOf,
        "/opportunities",
        JsonApiQuery.canonicalPairs(opportunitiesQuery)(query),
      );
    }),
  "opportunity.search": ({ payload }) =>
    Effect.map(Internal.findOpportunities(payload.meta), ({ items, nextCursor }) =>
      Handlers.collection(Arr.map(items, opportunityOf), { meta: { nextCursor } }),
    ),
  "opportunity.find-rotting": ({ params, query }) =>
    Effect.map(
      Internal.withOpportunities((opportunities) =>
        opportunities.findRotting(params.id, pageOf(query)),
      ),
      (page) =>
        collectionOf(
          page,
          opportunityOf,
          `/pipelines/${params.id}/rotting-opportunities`,
          JsonApiQuery.canonicalPairs(rottingQuery)(query),
        ),
    ),
  "opportunity.update": ({ params, payload: { data } }) =>
    updateOf(
      params,
      data,
      Internal.withOpportunities((opportunities) =>
        opportunities.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(opportunityDocument),
  "opportunity.move": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.move(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(opportunityDocument),
  "opportunity.win": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.win(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(opportunityDocument),
  "opportunity.lose": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.lose(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(opportunityDocument),
  "opportunity.reopen": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.reopen(params.id, meta.version),
    ).pipe(opportunityDocument),
  "opportunity.archive": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.archive(params.id, meta.version),
    ).pipe(opportunityDocument),
  "opportunity.restore": ({ params, payload: { meta } }) =>
    Internal.withOpportunities((opportunities) =>
      opportunities.restore(params.id, meta.version),
    ).pipe(opportunityDocument),
  "opportunity.forecast": ({ payload }) =>
    Effect.map(
      Internal.withOpportunities((opportunities) => opportunities.forecast(payload.meta)),
      (forecast) => ({ meta: Struct.omit(forecast, []) }),
    ),
  "opportunity.metrics": ({ payload }) =>
    Effect.map(
      Internal.withOpportunities((opportunities) => opportunities.metrics(payload.meta)),
      (metrics) => ({ meta: Struct.omit(metrics, []) }),
    ),
};
