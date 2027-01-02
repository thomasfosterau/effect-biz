/**
 * The ticket services over JSON:API: {@link StaffGroup} for a staff tool and
 * {@link CustomerGroup} for a help centre or portal. They are separate
 * groups, so that the customer's half of the OpenAPI document has no field
 * for an internal note, and a host can serve either alone. {@link QueueGroup}
 * sets up the queues.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link customerHandlers} for an example.
 *
 * @module
 */

import * as Api from "../Api.js";
import * as Attachments from "../Attachments.js";
import * as Audit from "../Audit.js";
import * as JsonApi from "../JsonApi.js";
import * as Party from "../party/Party.js";
import * as TimelineSource from "../party/TimelineSource.js";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as CannedResponse from "./CannedResponse.js";
import type * as CannedResponses from "./CannedResponses.js";
import * as CustomerTickets from "./CustomerTickets.js";
import * as Internal from "./internal/api.js";
import * as Report from "../Report.js";
import * as Queue from "./Queue.js";
import type * as Queues from "./Queues.js";
import type * as TicketRouting from "./TicketRouting.js";
import * as ResponseTargets from "./ResponseTargets.js";
import * as RoutingRules from "./RoutingRules.js";
import * as Ticket from "./Ticket.js";
import type * as TicketAttachment from "./TicketAttachment.js";
import * as TicketReports from "./TicketReports.js";
import type * as TicketTargets from "./TicketTargets.js";
import * as Tickets from "./Tickets.js";

const ticketFields = Ticket.Ticket.fields;
const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

/** A ticket as staff read it. */
const TicketResource = Resource.make("tickets", {
  id: Ticket.TicketId,
  attributes: {
    companyId: ticketFields.companyId.pipe(equality),
    number: ticketFields.number.pipe(equality),
    subject: ticketFields.subject,
    category: ticketFields.category,
    channel: Ticket.Channel.pipe(equality),
    priority: Ticket.Priority.pipe(equality),
    language: ticketFields.language,
    status: Ticket.Status.pipe(equality),
    /** The party that asked; `null` for a guest nobody has linked. */
    requesterId: Schema.OptionFromNullOr(Party.PartyId),
    /** What a guest gave of themselves. */
    guest: Schema.OptionFromNullOr(Ticket.GuestContact),
    organisationId: ticketFields.organisationId,
    queueId: ticketFields.queueId,
    assignee: ticketFields.assignee,
    articles: ticketFields.articles,
    /** The records it is about, and those started from it. */
    records: Schema.Array(Ticket.RecordLink),
    openedAt: Schema.DateTimeUtcFromString.pipe(range),
    lastMessageAt: Schema.DateTimeUtcFromString.pipe(range),
    clocks: ticketFields.clocks,
    /** When the next of its clocks is up; `dueBefore` lists by it. */
    dueAt: ticketFields.dueAt,
    /** What the requester thought of the help. */
    rating: ticketFields.rating,
    extensions: ticketFields.extensions,
  },
  meta: JsonApi.Meta,
});

const guestOf = (requester: Ticket.Requester): Option.Option<Ticket.GuestContact> =>
  Match.valueTags(requester, {
    PartyRequester: ({ guest }) => guest,
    GuestRequester: ({ guest }) => Option.some(guest),
  });

const ticketOf = (ticket: Ticket.Ticket) => ({
  type: "tickets" as const,
  id: ticket.id,
  attributes: {
    ...Struct.pick(ticket, [
      "companyId",
      "number",
      "subject",
      "category",
      "channel",
      "priority",
      "language",
      "status",
      "organisationId",
      "queueId",
      "assignee",
      "articles",
      "openedAt",
      "lastMessageAt",
      "clocks",
      "dueAt",
      "rating",
      "extensions",
    ]),
    requesterId: Ticket.requesterPartyId(ticket.requester),
    guest: guestOf(ticket.requester),
    records: Ticket.recordsOf(ticket),
  },
  meta: JsonApi.metaOf(ticket),
});

/** A message or an internal note as staff read it. */
const MessageResource = Resource.make("ticket-messages", {
  id: Ticket.TicketMessageId,
  attributes: {
    ticketId: Ticket.TicketId,
    by: Ticket.Side,
    /** The party that wrote it, when a customer did and is known. */
    partyId: Schema.OptionFromNullOr(Party.PartyId),
    /** The account that wrote it, when staff did. */
    account: Schema.OptionFromNullOr(Party.Account),
    visibility: Ticket.Visibility,
    body: Ticket.TicketMessage.fields.body,
    attachments: Ticket.MessageWithAttachments.fields.attachments,
  },
  meta: JsonApi.Meta,
});

const messageOf = (message: Ticket.MessageWithAttachments) => ({
  type: "ticket-messages" as const,
  id: message.id,
  attributes: {
    ...Struct.pick(message, ["ticketId", "visibility", "body", "attachments"]),
    by: Ticket.sideOf(message.author),
    ...Match.valueTags(message.author, {
      Customer: ({ partyId }) => ({ partyId, account: Option.none<Party.Account>() }),
      Staff: ({ account }) => ({
        partyId: Option.none<Party.PartyId>(),
        account: Option.some(account),
      }),
    }),
  },
  meta: JsonApi.metaOf(message),
});

/** A ticket as its customer reads it. */
const CustomerTicketResource = Resource.make("customer-tickets", {
  id: Ticket.TicketId,
  attributes: {
    ...Struct.omit(CustomerTickets.CustomerTicket.fields, ["id", "status"]),
    status: Ticket.Status.pipe(equality),
  },
});

const customerTicketOf = (ticket: CustomerTickets.CustomerTicket) => ({
  type: "customer-tickets" as const,
  id: ticket.id,
  attributes: Struct.omit(ticket, ["id"]),
});

/** A message as the customer reads it. */
const CustomerMessageResource = Resource.make("customer-ticket-messages", {
  id: Ticket.TicketMessageId,
  attributes: Struct.omit(CustomerTickets.CustomerMessage.fields, ["id"]),
});

const customerMessageOf = (message: CustomerTickets.CustomerMessage) => ({
  type: "customer-ticket-messages" as const,
  id: message.id,
  attributes: Struct.omit(message, ["id"]),
});

/** The payload that opens a ticket: a resource object with a command's input as its attributes. */
const openPayload = <const Type extends string, Input extends Schema.Top>(
  type: Type,
  attributes: Input,
) => Schema.Struct({ data: Schema.Struct({ type: Schema.Literal(type), attributes }) });

/** The version an action was decided on; one that only adds a message may leave it out. */
const { version } = JsonApi.VersionPayload.fields.meta.fields;
const optionalVersion = Schema.optionalKey(Audit.Version);

const ticketsQuery = JsonApiQuery.schema(TicketResource, {
  filter: true,
  sort: ["openedAt", "lastMessageAt", "number", "dueAt"],
  page: JsonApi.page,
  parameters: {
    ...JsonApi.listParameters,
    requesterId: Schema.optionalKey(Party.PartyId),
    organisationId: Schema.optionalKey(Party.PartyId),
    queueId: Schema.optionalKey(Queue.QueueId),
    dueBefore: Schema.optionalKey(Schema.DateTimeUtcFromString),
    assigneeType: Schema.optionalKey(Schema.String),
    assigneeId: Schema.optionalKey(Schema.String),
    recordType: Schema.optionalKey(TimelineSource.RecordRef.fields.type),
    recordId: Schema.optionalKey(TimelineSource.RecordRef.fields.id),
  },
});

const messagesQuery = JsonApiQuery.schema(MessageResource, { page: JsonApi.page });

const customerTicketsQuery = JsonApiQuery.schema(CustomerTicketResource, {
  filter: true,
  page: JsonApi.page,
  parameters: {
    searchText: JsonApi.listParameters.searchText,
    organisationId: Schema.optionalKey(Party.PartyId),
    latestBy: Schema.optionalKey(Internal.Latest),
  },
});

const customerMessagesQuery = JsonApiQuery.schema(CustomerMessageResource, { page: JsonApi.page });

/** What a read of one ticket is refused with. */
const readErrors = [JsonApi.NotFound, JsonApi.ValidationError] as const;

/** What a command on a ticket is refused with. */
const commandErrors = [
  ...readErrors,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
] as const;

/** What a command with rules of its own is refused with. */
const ruleErrors = [...commandErrors, JsonApi.BusinessRuleViolation] as const;

/** What opening a ticket is refused with. */
const openErrors = [
  ...readErrors,
  JsonApi.ConcurrencyConflict,
  JsonApi.BusinessRuleViolation,
] as const;

/** What a list is refused with. */
const listErrors = [JsonApi.NotFound, JsonApi.InvalidQuery] as const;

/**
 * A file's bytes, under the messages' path. Always octets, as the type a
 * sender claimed would have a browser run what it should save.
 */
const download = <const Path extends `/${string}`>(path: Path) =>
  HttpApiEndpoint.get("attachment.download", `${path}/:id/attachments/:attachmentId`, {
    params: { id: Ticket.TicketId, attachmentId: Attachments.AttachmentId },
    success: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
    error: [JsonApi.NotFound, JsonApi.ValidationError, JsonApi.BusinessRuleViolation],
  });

const downloadOf = Effect.map(({ attachment, content }: TicketAttachment.Download) =>
  HttpServerResponse.uint8Array(content, {
    contentType: "application/octet-stream",
    headers: Attachments.downloadHeaders(attachment.name),
  }),
);

/** Every command and query of `Tickets`, but `openAsGuest`, which is a customer's. */
export const StaffGroup = Group.make("tickets")
  .add(
    Endpoint.create(TicketResource, {
      identifier: "ticket.open",
      payload: openPayload("tickets", Ticket.OpenInput),
      idempotency: true,
      error: openErrors,
    }),
    Endpoint.get(TicketResource, { identifier: "ticket.get", error: readErrors }),
    Endpoint.list(TicketResource, {
      identifier: "ticket.list",
      query: ticketsQuery,
      error: listErrors,
    }),
    Endpoint.update(TicketResource, {
      identifier: "ticket.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("tickets"),
          id: Ticket.TicketId,
          attributes: Ticket.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.reply", {
      path: "/tickets/:id/reply",
      payload: JsonApi.actionPayload({ ...Ticket.ReplyInput.fields, version: optionalVersion }),
      success: MessageResource.document(),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.reply-as-requester", {
      path: "/tickets/:id/reply-as-requester",
      payload: JsonApi.actionPayload({ ...Ticket.MessageInput.fields, version: optionalVersion }),
      success: MessageResource.document(),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.rate-as-requester", {
      path: "/tickets/:id/rate-as-requester",
      payload: JsonApi.actionPayload({ ...Ticket.RatingInput.fields, version: optionalVersion }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.add-internal-note", {
      path: "/tickets/:id/add-internal-note",
      payload: JsonApi.actionPayload(Ticket.MessageInput.fields),
      success: MessageResource.document(),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.assign", {
      path: "/tickets/:id/assign",
      payload: JsonApi.actionPayload({ assignee: Party.Account, version }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.unassign", {
      path: "/tickets/:id/unassign",
      payload: JsonApi.VersionPayload,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.move-to-queue", {
      path: "/tickets/:id/move-to-queue",
      payload: JsonApi.actionPayload({ queueId: Queue.QueueId, version }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.set-status", {
      path: "/tickets/:id/set-status",
      payload: JsonApi.actionPayload({ status: Ticket.Status, version }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.link-article", {
      path: "/tickets/:id/link-article",
      payload: JsonApi.actionPayload({ ...Ticket.ArticleInput.fields, version }),
      error: ruleErrors,
    }),
    Endpoint.action(TicketResource, "ticket.link-record", {
      path: "/tickets/:id/link-record",
      payload: JsonApi.actionPayload({ ...Ticket.RecordInput.fields, version }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.unlink-record", {
      path: "/tickets/:id/unlink-record",
      payload: JsonApi.actionPayload({ record: Ticket.RecordInput.fields.record, version }),
      error: ruleErrors,
    }),
    Endpoint.get(TicketResource, {
      identifier: "ticket.suggest-requesters",
      path: "/tickets/:id/suggested-requesters",
      success: JsonApi.actionPayload({ partyIds: Schema.Array(Party.PartyId) }),
      error: readErrors,
    }),
    Endpoint.action(TicketResource, "ticket.link-requester", {
      path: "/tickets/:id/link-requester",
      payload: JsonApi.actionPayload({ partyId: Party.PartyId, version }),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(TicketResource, "ticket.link-verified-guest", {
      path: "/tickets/link-verified-guest",
      payload: JsonApi.actionPayload({ email: Ticket.Email, partyId: Party.PartyId }),
      success: TicketResource.collection(),
      error: ruleErrors,
    }),
    Endpoint.list(MessageResource, {
      identifier: "message.list",
      path: "/tickets/:id/messages",
      params: { id: Ticket.TicketId },
      query: messagesQuery,
      error: listErrors,
    }),
    download("/tickets"),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const queueFields = Queue.Queue.fields;

const QueueResource = Resource.make("ticket-queues", {
  id: Queue.QueueId,
  attributes: {
    ...Struct.omit(queueFields, ["id", "audit"]),
    companyId: queueFields.companyId.pipe(equality),
    name: queueFields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const queueOf = (queue: Queue.Queue) => ({
  type: "ticket-queues" as const,
  id: queue.id,
  attributes: Struct.omit(queue, ["id", "audit"]),
  meta: JsonApi.metaOf(queue),
});

const queuesQuery = JsonApiQuery.schema(QueueResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

/** The company's routing rules, as a list of one, or of none before it has any. */
const RoutingResource = Resource.make("ticket-routing", {
  id: RoutingRules.RoutingId,
  attributes: Struct.omit(RoutingRules.RoutingRules.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const RoutingDocument = [
  MediaType.asJsonApi(
    RoutingResource.document().annotate({ identifier: "TicketRoutingDocument" }),
    200,
  ),
] as const;

const routingOf = (routing: RoutingRules.RoutingRules) => ({
  type: "ticket-routing" as const,
  id: routing.id,
  attributes: Struct.omit(routing, ["id", "audit"]),
  meta: JsonApi.metaOf(routing),
});

/** Every command and query of `Queues` and `TicketRouting`. */
export const QueueGroup = Group.make("ticket-queues")
  .add(
    Endpoint.create(QueueResource, {
      identifier: "queue.create",
      payload: JsonApi.createPayload("ticket-queues", Queue.CreateInput),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.get(QueueResource, { identifier: "queue.get", error: JsonApi.NotFound }),
    Endpoint.list(QueueResource, {
      identifier: "queue.list",
      query: queuesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(QueueResource, {
      identifier: "queue.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("ticket-queues"),
          id: Queue.QueueId,
          attributes: Queue.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: commandErrors,
    }),
    Endpoint.action(QueueResource, "queue.archive", {
      path: "/ticket-queues/:id/archive",
      payload: JsonApi.VersionPayload,
      error: ruleErrors,
    }),
    Endpoint.action(QueueResource, "queue.restore", {
      path: "/ticket-queues/:id/restore",
      payload: JsonApi.VersionPayload,
      error: commandErrors,
    }),
    Endpoint.list(RoutingResource, { identifier: "routing.get" }),
    Endpoint.collectionAction(RoutingResource, "routing.configure", {
      method: "PATCH",
      path: "/ticket-routing",
      payload: JsonApi.actionPayload({
        ...RoutingRules.ConfigureInput.fields,
        version: optionalVersion,
      }),
      success: RoutingDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const responseFields = CannedResponse.CannedResponse.fields;

const ResponseResource = Resource.make("canned-responses", {
  id: CannedResponse.CannedResponseId,
  attributes: {
    ...Struct.omit(responseFields, ["id", "audit"]),
    companyId: responseFields.companyId.pipe(equality),
    name: responseFields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const responseOf = (response: CannedResponse.CannedResponse) => ({
  type: "canned-responses" as const,
  id: response.id,
  attributes: Struct.omit(response, ["id", "audit"]),
  meta: JsonApi.metaOf(response),
});

const responsesQuery = JsonApiQuery.schema(ResponseResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: { ...JsonApi.listParameters, queueId: Schema.optionalKey(Queue.QueueId) },
});

/** Every command and query of `CannedResponses`. */
export const ResponseGroup = Group.make("canned-responses")
  .add(
    Endpoint.create(ResponseResource, {
      identifier: "response.create",
      payload: JsonApi.createPayload("canned-responses", CannedResponse.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ResponseResource, { identifier: "response.get", error: JsonApi.NotFound }),
    Endpoint.list(ResponseResource, {
      identifier: "response.list",
      query: responsesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ResponseResource, {
      identifier: "response.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("canned-responses"),
          id: CannedResponse.CannedResponseId,
          attributes: CannedResponse.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(ResponseResource, "response.archive", {
      path: "/canned-responses/:id/archive",
      payload: JsonApi.VersionPayload,
      error: commandErrors,
    }),
    Endpoint.action(ResponseResource, "response.restore", {
      path: "/canned-responses/:id/restore",
      payload: JsonApi.VersionPayload,
      error: commandErrors,
    }),
    Endpoint.action(ResponseResource, "response.draft", {
      path: "/canned-responses/:id/draft",
      payload: JsonApi.actionPayload(CannedResponse.DraftInput.fields),
      success: JsonApi.actionPayload(CannedResponse.Draft.fields),
      error: [...readErrors, JsonApi.InvalidTransition],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** The company's hours and targets, as a list of one, or of none before it has any. */
const TargetsResource = Resource.make("ticket-targets", {
  id: ResponseTargets.TargetsId,
  attributes: Struct.omit(ResponseTargets.ResponseTargets.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const TargetsDocument = [
  MediaType.asJsonApi(
    TargetsResource.document().annotate({ identifier: "TicketTargetsDocument" }),
    200,
  ),
] as const;

const targetsOf = (targets: ResponseTargets.ResponseTargets) => ({
  type: "ticket-targets" as const,
  id: targets.id,
  attributes: Struct.omit(targets, ["id", "audit"]),
  meta: JsonApi.metaOf(targets),
});

/** The tickets that a command of targets changed. */
const Changed = JsonApi.actionPayload({ ticketIds: Schema.Array(Ticket.TicketId) });

/** Every command and query of `TicketTargets`. */
export const TargetGroup = Group.make("ticket-targets")
  .add(
    Endpoint.list(TargetsResource, { identifier: "target.get" }),
    Endpoint.collectionAction(TargetsResource, "target.configure", {
      method: "PATCH",
      path: "/ticket-targets",
      payload: JsonApi.actionPayload({
        ...ResponseTargets.ConfigureInput.fields,
        version: optionalVersion,
      }),
      success: TargetsDocument,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(TargetsResource, "target.apply-to-open", {
      path: "/ticket-targets/apply-to-open",
      success: Changed,
      error: ruleErrors,
    }),
    Endpoint.collectionAction(TargetsResource, "target.announce-due", {
      path: "/ticket-targets/announce-due",
      success: Changed,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every query of `TicketReports`. */
export const ReportGroup = Group.make("ticket-reports")
  .add(
    Endpoint.collectionAction(TicketResource, "targets.query", {
      path: "/tickets/targets",
      payload: Schema.Struct({ meta: Report.requestOf(TicketReports.Targets) }),
      success: Schema.Struct({ meta: Api.page(Report.rowOf(TicketReports.Targets)) }),
      error: JsonApi.ValidationError,
    }),
    Endpoint.collectionAction(TicketResource, "ratings.query", {
      path: "/tickets/ratings",
      payload: Schema.Struct({ meta: Report.requestOf(TicketReports.Ratings) }),
      success: Schema.Struct({ meta: Api.page(Report.rowOf(TicketReports.Ratings)) }),
      error: JsonApi.ValidationError,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** Every command and query of `CustomerTickets`, and a guest's form. */
export const CustomerGroup = Group.make("customer-tickets")
  .add(
    Endpoint.create(CustomerTicketResource, {
      identifier: "ticket.open",
      payload: openPayload("customer-tickets", Ticket.CustomerInput),
      idempotency: true,
      error: openErrors,
    }),
    Endpoint.collectionAction(CustomerTicketResource, "ticket.open-as-guest", {
      path: "/customer-tickets/open-as-guest",
      payload: JsonApi.actionPayload(Ticket.GuestInput.fields),
      success: JsonApi.actionPayload(Tickets.Receipt.fields),
      idempotency: true,
      error: openErrors,
    }),
    Endpoint.get(CustomerTicketResource, { identifier: "ticket.get", error: JsonApi.NotFound }),
    Endpoint.list(CustomerTicketResource, {
      identifier: "ticket.list",
      query: customerTicketsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(CustomerTicketResource, "ticket.reply", {
      path: "/customer-tickets/:id/reply",
      payload: JsonApi.actionPayload(Ticket.MessageInput.fields),
      success: CustomerMessageResource.document(),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.action(CustomerTicketResource, "ticket.rate", {
      path: "/customer-tickets/:id/rate",
      payload: JsonApi.actionPayload(Ticket.RatingInput.fields),
      error: ruleErrors,
    }),
    Endpoint.list(CustomerMessageResource, {
      identifier: "message.list",
      path: "/customer-tickets/:id/messages",
      params: { id: Ticket.TicketId },
      query: customerMessagesQuery,
      error: listErrors,
    }),
    download("/customer-tickets"),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/** The statuses that meet every condition of a filter on status. */
const statusesOf = ({
  eq,
  in: among,
}: (typeof Internal.ListTickets.Type)["query"]): Option.Option<ReadonlyArray<Ticket.Status>> =>
  Array.match(
    Array.getSomes([
      Option.fromUndefinedOr(eq?.status).pipe(Option.map(Array.of)),
      Option.fromUndefinedOr(among?.status),
    ]),
    {
      onEmpty: Option.none,
      onNonEmpty: ([first, ...rest]) =>
        Option.some(
          Array.reduce(rest, first, (all, statuses) => Array.intersection(all, statuses)),
        ),
    },
  );

const ticketDocument = Effect.map((ticket: Ticket.Ticket) => Handlers.data(ticketOf(ticket)));

const messageDocument = Effect.map((message: Ticket.MessageWithAttachments) =>
  Handlers.data(messageOf(message)),
);

/**
 * The handlers of {@link StaffGroup}, over the `Tickets` service. The host
 * implements the group with them: `HttpApiBuilder.group(HostApi, "tickets",
 * (handlers) => handlers.handleAll(staffHandlers))`.
 */
export const staffHandlers: JsonApi.HandlersOf<
  typeof StaffGroup,
  Tickets.Tickets | Api.CallerServices
> = {
  "ticket.open": ({ payload }) =>
    Internal.asStaff((tickets) => tickets.open(payload.data.attributes)).pipe(ticketDocument),
  "ticket.get": ({ params }) =>
    Internal.asStaff((tickets) => tickets.get(params.id)).pipe(ticketDocument),
  "ticket.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListTickets, query);
      const assignee = yield* JsonApi.pairOf(query, ["assigneeType", "assigneeId"]);
      const record = yield* JsonApi.pairOf(query, ["recordType", "recordId"]);
      const { requesterId, organisationId, queueId, dueBefore } = query;
      const page = yield* Internal.listTickets({
        ...request,
        query: {
          ...request.query,
          ...(dueBefore !== undefined && {
            range: { ...request.query.range, dueAt: { lt: dueBefore } },
          }),
        },
        concerning: {
          ...(requesterId !== undefined && { requester: requesterId }),
          ...(organisationId !== undefined && { organisation: organisationId }),
          ...(queueId !== undefined && { queue: queueId }),
          ...(Option.isSome(assignee) && { assignee: assignee.value }),
          ...(Option.isSome(record) && { record: record.value }),
        },
      });

      return JsonApi.collectionOf(
        page,
        ticketOf,
        "/tickets",
        JsonApiQuery.canonicalPairs(ticketsQuery)(query),
      );
    }),
  "ticket.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.asStaff((tickets) => tickets.update(params.id, data.attributes, data.meta.version)),
    ).pipe(ticketDocument),
  "ticket.reply": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.reply(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(messageDocument),
  "ticket.reply-as-requester": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.replyAsRequester(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(messageDocument),
  "ticket.rate-as-requester": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.rateAsRequester(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(ticketDocument),
  "ticket.add-internal-note": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.addInternalNote(params.id, meta)).pipe(messageDocument),
  "ticket.assign": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.assign(params.id, meta.assignee, meta.version)).pipe(
      ticketDocument,
    ),
  "ticket.unassign": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.unassign(params.id, meta.version)).pipe(ticketDocument),
  "ticket.move-to-queue": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.moveToQueue(params.id, meta.queueId, meta.version)).pipe(
      ticketDocument,
    ),
  "ticket.set-status": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.setStatus(params.id, meta.status, meta.version)).pipe(
      ticketDocument,
    ),
  "ticket.link-article": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.linkArticle(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(ticketDocument),
  "ticket.link-record": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.linkRecord(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(ticketDocument),
  "ticket.unlink-record": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.unlinkRecord(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(ticketDocument),
  "ticket.suggest-requesters": ({ params }) =>
    Effect.map(
      Internal.asStaff((tickets) => tickets.suggestRequesters(params.id)),
      (partyIds) => ({ meta: { partyIds } }),
    ),
  "ticket.link-requester": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.linkRequester(params.id, meta.partyId, meta.version),
    ).pipe(ticketDocument),
  "ticket.link-verified-guest": ({ payload: { meta } }) =>
    Effect.map(
      Internal.asStaff((tickets) => tickets.linkVerifiedGuest(meta.email, meta.partyId)),
      (linked) => Handlers.collection(Array.map(linked, ticketOf)),
    ),
  "message.list": ({ params, query }) =>
    Effect.map(
      Internal.asStaff((tickets) => tickets.messages(params.id, JsonApi.pageRequestOf(query))),
      (page) =>
        JsonApi.collectionOf(
          page,
          messageOf,
          `/tickets/${params.id}/messages`,
          JsonApiQuery.canonicalPairs(messagesQuery)(query),
        ),
    ),
  "attachment.download": ({ params }) =>
    Internal.asStaff((tickets) => tickets.attachment(params.id, params.attachmentId)).pipe(
      downloadOf,
    ),
};

const queueDocument = Effect.map((queue: Queue.Queue) => Handlers.data(queueOf(queue)));

/** The handlers of {@link QueueGroup}, over the `Queues` and `TicketRouting` services. */
export const queueHandlers: JsonApi.HandlersOf<
  typeof QueueGroup,
  Queues.Queues | TicketRouting.TicketRouting | Api.CallerServices
> = {
  "queue.create": ({ payload }) =>
    Internal.withQueues((queues) => queues.create(payload.data.attributes)).pipe(queueDocument),
  "queue.get": ({ params }) =>
    Internal.withQueues((queues) => queues.get(params.id)).pipe(queueDocument),
  "queue.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListQueues, query);

      return JsonApi.collectionOf(
        yield* Internal.findQueues(request),
        queueOf,
        "/ticket-queues",
        JsonApiQuery.canonicalPairs(queuesQuery)(query),
      );
    }),
  "queue.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withQueues((queues) => queues.update(params.id, data.attributes, data.meta.version)),
    ).pipe(queueDocument),
  "queue.archive": ({ params, payload: { meta } }) =>
    Internal.withQueues((queues) => queues.archive(params.id, meta.version)).pipe(queueDocument),
  "queue.restore": ({ params, payload: { meta } }) =>
    Internal.withQueues((queues) => queues.restore(params.id, meta.version)).pipe(queueDocument),
  "routing.get": () =>
    Effect.map(
      Internal.withRouting((routing) => routing.get),
      (rules) => Handlers.collection(Array.map(Option.toArray(rules), routingOf)),
    ),
  "routing.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withRouting((routing) =>
        routing.configure(Struct.omit(meta, ["version"]), meta.version),
      ),
      (rules) => Handlers.data(routingOf(rules)),
    ),
};

const responseDocument = Effect.map((response: CannedResponse.CannedResponse) =>
  Handlers.data(responseOf(response)),
);

/** The handlers of {@link ResponseGroup}, over the `CannedResponses` service. */
export const responseHandlers: JsonApi.HandlersOf<
  typeof ResponseGroup,
  CannedResponses.CannedResponses | Api.CallerServices
> = {
  "response.create": ({ payload }) =>
    Internal.withResponses((responses) => responses.create(payload.data.attributes)).pipe(
      responseDocument,
    ),
  "response.get": ({ params }) =>
    Internal.withResponses((responses) => responses.get(params.id)).pipe(responseDocument),
  "response.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListResponses, query);
      const { queueId } = query;

      return JsonApi.collectionOf(
        yield* Internal.findResponses({ ...request, ...(queueId !== undefined && { queueId }) }),
        responseOf,
        "/canned-responses",
        JsonApiQuery.canonicalPairs(responsesQuery)(query),
      );
    }),
  "response.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withResponses((responses) =>
        responses.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(responseDocument),
  "response.archive": ({ params, payload: { meta } }) =>
    Internal.withResponses((responses) => responses.archive(params.id, meta.version)).pipe(
      responseDocument,
    ),
  "response.restore": ({ params, payload: { meta } }) =>
    Internal.withResponses((responses) => responses.restore(params.id, meta.version)).pipe(
      responseDocument,
    ),
  "response.draft": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.withResponses((responses) => responses.draft(params.id, meta)),
      ({ body, articles }) => ({ meta: { body, articles } }),
    ),
};

const changedDocument = Effect.map((ticketIds: ReadonlyArray<Ticket.TicketId>) => ({
  meta: { ticketIds },
}));

/** The handlers of {@link TargetGroup}, over the `TicketTargets` service. */
export const targetHandlers: JsonApi.HandlersOf<
  typeof TargetGroup,
  TicketTargets.TicketTargets | Api.CallerServices
> = {
  "target.get": () =>
    Effect.map(
      Internal.withTargets((targets) => targets.get),
      (found) => Handlers.collection(Array.map(Option.toArray(found), targetsOf)),
    ),
  "target.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withTargets((targets) =>
        targets.configure(Struct.omit(meta, ["version"]), meta.version),
      ),
      (configured) => Handlers.data(targetsOf(configured)),
    ),
  "target.apply-to-open": () =>
    Internal.withTargets((targets) => targets.applyToOpen).pipe(changedDocument),
  "target.announce-due": () =>
    Internal.withTargets((targets) => targets.announceDue).pipe(changedDocument),
};

/** The handlers of {@link ReportGroup}, over the `TicketReports` service. */
export const reportHandlers: JsonApi.HandlersOf<
  typeof ReportGroup,
  TicketReports.TicketReports | Api.CallerServices
> = {
  "targets.query": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReports((reports) => reports.targets(meta)),
      (page) => ({ meta: page }),
    ),
  "ratings.query": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withReports((reports) => reports.ratings(meta)),
      (page) => ({ meta: page }),
    ),
};

const customerTicketDocument = Effect.map((ticket: CustomerTickets.CustomerTicket) =>
  Handlers.data(customerTicketOf(ticket)),
);

/**
 * The handlers of {@link CustomerGroup}, over `CustomerTickets` and, for a
 * guest's form, `Tickets`.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as TicketsHttpApi from "@thomasfosterau/effect-biz/service/HttpApi";
 *
 * // A help centre's API: its other groups, then the customers' tickets.
 * const HelpCentre = HttpApi.make("help-centre").add(TicketsHttpApi.CustomerGroup);
 *
 * // Give it the ticket services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const TicketsLive = HttpApiBuilder.group(HelpCentre, "customer-tickets", (handlers) =>
 *   handlers.handleAll(TicketsHttpApi.customerHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HelpCentre);
 * console.log(paths["/customer-tickets/{id}/reply"]?.post?.operationId); // "customer-tickets.ticket.reply"
 * ```
 */
export const customerHandlers: JsonApi.HandlersOf<
  typeof CustomerGroup,
  CustomerTickets.CustomerTickets | Tickets.Tickets | Api.CallerServices
> = {
  "ticket.open": ({ payload }) =>
    Internal.asCustomer((tickets) => tickets.open(payload.data.attributes)).pipe(
      customerTicketDocument,
    ),
  "ticket.open-as-guest": ({ payload }) =>
    Effect.map(
      Internal.asStaff((tickets) => tickets.openAsGuest(payload.meta)),
      ({ ticketId, number }) => ({ meta: { ticketId, number } }),
    ),
  "ticket.get": ({ params }) =>
    Internal.asCustomer((tickets) => tickets.get(params.id)).pipe(customerTicketDocument),
  "ticket.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListTickets, query);
      const status = statusesOf(request.query);
      const { organisationId, searchText, latestBy } = query;
      const page = yield* Internal.asCustomer((tickets) =>
        tickets.find(
          {
            ...(Option.isSome(status) && { status: status.value }),
            ...(organisationId !== undefined && { organisationId }),
            ...(searchText !== undefined && { search: searchText }),
            ...(latestBy !== undefined && { latest: latestBy }),
          },
          request.page,
        ),
      );

      return JsonApi.collectionOf(
        page,
        customerTicketOf,
        "/customer-tickets",
        JsonApiQuery.canonicalPairs(customerTicketsQuery)(query),
      );
    }),
  "ticket.reply": ({ params, payload: { meta } }) =>
    Effect.map(
      Internal.asCustomer((tickets) => tickets.reply(params.id, meta)),
      (message) => Handlers.data(customerMessageOf(message)),
    ),
  "ticket.rate": ({ params, payload: { meta } }) =>
    Internal.asCustomer((tickets) => tickets.rate(params.id, meta)).pipe(customerTicketDocument),
  "message.list": ({ params, query }) =>
    Effect.map(
      Internal.asCustomer((tickets) => tickets.messages(params.id, JsonApi.pageRequestOf(query))),
      (page) =>
        JsonApi.collectionOf(
          page,
          customerMessageOf,
          `/customer-tickets/${params.id}/messages`,
          JsonApiQuery.canonicalPairs(customerMessagesQuery)(query),
        ),
    ),
  "attachment.download": ({ params }) =>
    Internal.asCustomer((tickets) => tickets.attachment(params.id, params.attachmentId)).pipe(
      downloadOf,
    ),
};
