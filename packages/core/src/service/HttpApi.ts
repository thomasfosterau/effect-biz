/**
 * The ticket services over JSON:API: {@link StaffGroup} for a staff tool and
 * {@link CustomerGroup} for a help centre or portal. They are separate
 * groups, so that the customer's half of the OpenAPI document has no field
 * for an internal note, and a host can serve either alone.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the package does.
 *
 * See {@link customerHandlers} for an example.
 *
 * @module
 */

import type * as Api from "../Api.js";
import * as Attachments from "../Attachments.js";
import * as Audit from "../Audit.js";
import * as BizError from "../BizError.js";
import * as JsonApi from "../JsonApi.js";
import type * as Page from "../Page.js";
import * as Party from "../party/Party.js";
import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as CustomerTickets from "./CustomerTickets.js";
import * as Internal from "./internal/api.js";
import * as Ticket from "./Ticket.js";
import type * as TicketAttachment from "./TicketAttachment.js";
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
    status: Ticket.Status.pipe(equality),
    /** The party that asked; `null` for a guest nobody has linked. */
    requesterId: Schema.OptionFromNullOr(Party.PartyId),
    /** What a guest gave of themselves. */
    guest: Schema.OptionFromNullOr(Ticket.GuestContact),
    organisationId: ticketFields.organisationId,
    assignee: ticketFields.assignee,
    articles: ticketFields.articles,
    openedAt: Schema.DateTimeUtcFromString.pipe(range),
    lastMessageAt: Schema.DateTimeUtcFromString.pipe(range),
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
      "status",
      "organisationId",
      "assignee",
      "articles",
      "openedAt",
      "lastMessageAt",
      "extensions",
    ]),
    requesterId: Ticket.requesterPartyId(ticket.requester),
    guest: guestOf(ticket.requester),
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

/** An action's payload: its input, in the document's `meta`. */
const actionPayload = <Fields extends Schema.Struct.Fields>(input: Fields) =>
  Schema.Struct({ meta: Schema.Struct(input) });

/** The version an action was decided on; one that only adds a message may leave it out. */
const { version } = JsonApi.VersionPayload.fields.meta.fields;
const optionalVersion = Schema.optionalKey(Audit.Version);

const ticketsQuery = JsonApiQuery.schema(TicketResource, {
  filter: true,
  sort: ["openedAt", "lastMessageAt", "number"],
  page: JsonApi.page,
  parameters: {
    ...JsonApi.listParameters,
    requesterId: Schema.optionalKey(Party.PartyId),
    organisationId: Schema.optionalKey(Party.PartyId),
    assigneeType: Schema.optionalKey(Schema.String),
    assigneeId: Schema.optionalKey(Schema.String),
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
      payload: actionPayload({ ...Ticket.ReplyInput.fields, version: optionalVersion }),
      success: MessageResource.document(),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.reply-as-requester", {
      path: "/tickets/:id/reply-as-requester",
      payload: actionPayload({ ...Ticket.MessageInput.fields, version: optionalVersion }),
      success: MessageResource.document(),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.add-internal-note", {
      path: "/tickets/:id/add-internal-note",
      payload: actionPayload(Ticket.MessageInput.fields),
      success: MessageResource.document(),
      idempotency: true,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.assign", {
      path: "/tickets/:id/assign",
      payload: actionPayload({ assignee: Party.Account, version }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.unassign", {
      path: "/tickets/:id/unassign",
      payload: JsonApi.VersionPayload,
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.set-status", {
      path: "/tickets/:id/set-status",
      payload: actionPayload({ status: Ticket.Status, version }),
      error: commandErrors,
    }),
    Endpoint.action(TicketResource, "ticket.link-article", {
      path: "/tickets/:id/link-article",
      payload: actionPayload({ ...Ticket.ArticleInput.fields, version }),
      error: ruleErrors,
    }),
    Endpoint.get(TicketResource, {
      identifier: "ticket.suggest-requesters",
      path: "/tickets/:id/suggested-requesters",
      success: actionPayload({ partyIds: Schema.Array(Party.PartyId) }),
      error: readErrors,
    }),
    Endpoint.action(TicketResource, "ticket.link-requester", {
      path: "/tickets/:id/link-requester",
      payload: actionPayload({ partyId: Party.PartyId, version }),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(TicketResource, "ticket.link-verified-guest", {
      path: "/tickets/link-verified-guest",
      payload: actionPayload({ email: Ticket.Email, partyId: Party.PartyId }),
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
  .annotate(HttpApi.PayloadParseOptions, Internal.requestOptions)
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
      payload: actionPayload(Ticket.GuestInput.fields),
      success: actionPayload(Tickets.Receipt.fields),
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
      payload: actionPayload(Ticket.MessageInput.fields),
      success: CustomerMessageResource.document(),
      idempotency: true,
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
  .annotate(HttpApi.PayloadParseOptions, Internal.requestOptions)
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

const issue = (path: ReadonlyArray<string>, message: string) =>
  new BizError.ValidationError({ issues: [new BizError.Issue({ path, message })] });

/** The staff account a list names, both halves of it or neither. */
const assigneeOf = ({
  assigneeType,
  assigneeId,
}: {
  readonly assigneeType?: string;
  readonly assigneeId?: string;
}): Effect.Effect<{ readonly assignee?: Party.Account }, BizError.ValidationError> => {
  if (assigneeType !== undefined && assigneeId !== undefined) {
    return Effect.succeed({ assignee: { type: assigneeType, id: assigneeId } });
  }
  return assigneeType === undefined && assigneeId === undefined
    ? Effect.succeed({})
    : Effect.fail(
        issue(
          [assigneeType === undefined ? "assigneeType" : "assigneeId"],
          "Give both assigneeType and assigneeId",
        ),
      );
};

/** The statuses that meet every condition of a filter on status. */
const statusesOf = ({
  eq,
  in: among,
}: (typeof Internal.ListTickets.Type)["query"]): Option.Option<ReadonlyArray<Ticket.Status>> =>
  Arr.match(
    Arr.getSomes([
      Option.fromUndefinedOr(eq?.status).pipe(Option.map(Arr.of)),
      Option.fromUndefinedOr(among?.status),
    ]),
    {
      onEmpty: Option.none,
      onNonEmpty: ([first, ...rest]) =>
        Option.some(Arr.reduce(rest, first, (all, statuses) => Arr.intersection(all, statuses))),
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
export const staffHandlers: HandlersOf<typeof StaffGroup, Tickets.Tickets | Api.CallerServices> = {
  "ticket.open": ({ payload }) =>
    Internal.asStaff((tickets) => tickets.open(payload.data.attributes)).pipe(ticketDocument),
  "ticket.get": ({ params }) =>
    Internal.asStaff((tickets) => tickets.get(params.id)).pipe(ticketDocument),
  "ticket.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListTickets, query);
      const { requesterId, organisationId } = query;
      const page = yield* Internal.listTickets({
        ...request,
        concerning: {
          ...(requesterId !== undefined && { requester: requesterId }),
          ...(organisationId !== undefined && { organisation: organisationId }),
          ...(yield* assigneeOf(query)),
        },
      });
      return collectionOf(
        page,
        ticketOf,
        "/tickets",
        JsonApiQuery.canonicalPairs(ticketsQuery)(query),
      );
    }),
  "ticket.update": ({ params, payload: { data } }) =>
    data.id === params.id
      ? Internal.asStaff((tickets) =>
          tickets.update(params.id, data.attributes, data.meta.version),
        ).pipe(ticketDocument)
      : Effect.fail(issue(["id"], "Not the id of the ticket at this address")),
  "ticket.reply": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.reply(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(messageDocument),
  "ticket.reply-as-requester": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.replyAsRequester(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(messageDocument),
  "ticket.add-internal-note": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.addInternalNote(params.id, meta)).pipe(messageDocument),
  "ticket.assign": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.assign(params.id, meta.assignee, meta.version)).pipe(
      ticketDocument,
    ),
  "ticket.unassign": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.unassign(params.id, meta.version)).pipe(ticketDocument),
  "ticket.set-status": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) => tickets.setStatus(params.id, meta.status, meta.version)).pipe(
      ticketDocument,
    ),
  "ticket.link-article": ({ params, payload: { meta } }) =>
    Internal.asStaff((tickets) =>
      tickets.linkArticle(params.id, Struct.omit(meta, ["version"]), meta.version),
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
      (linked) => Handlers.collection(Arr.map(linked, ticketOf)),
    ),
  "message.list": ({ params, query }) =>
    Effect.map(
      Internal.asStaff((tickets) => tickets.messages(params.id, pageOf(query))),
      (page) =>
        collectionOf(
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
export const customerHandlers: HandlersOf<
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
      return collectionOf(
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
  "message.list": ({ params, query }) =>
    Effect.map(
      Internal.asCustomer((tickets) => tickets.messages(params.id, pageOf(query))),
      (page) =>
        collectionOf(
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
