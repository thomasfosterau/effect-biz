/**
 * The ticket services over `effect/rpc`: {@link StaffRpcs} for a staff tool
 * and {@link CustomerRpcs} for a help centre or portal. They are separate
 * groups, so that a customer's client has no command, and no schema, that
 * carries an internal note. {@link QueueRpcs} sets up the queues,
 * {@link ResponseRpcs} the canned responses, {@link TargetRpcs} the response targets, and {@link ReportRpcs} answers the
 * reports.
 *
 * See {@link layerCustomer} for an example.
 *
 * @module
 */

import * as Api from "../Api.js";
import * as Attachments from "../Attachments.js";
import * as Audit from "../Audit.js";
import * as Party from "../party/Party.js";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as CannedResponse from "./CannedResponse.js";
import * as CustomerTickets from "./CustomerTickets.js";
import * as Internal from "./internal/api.js";
import * as Report from "../Report.js";
import * as Queue from "./Queue.js";
import * as ResponseTargets from "./ResponseTargets.js";
import * as RoutingRules from "./RoutingRules.js";
import * as Ticket from "./Ticket.js";
import * as TicketAttachment from "./TicketAttachment.js";
import * as TicketReports from "./TicketReports.js";
import * as Tickets from "./Tickets.js";

const id = Ticket.TicketId;
const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

/** A file on a message, as either side reads it. */
const attachmentGet = Rpc.make("attachment.get", {
  payload: { ticketId: id, attachmentId: Attachments.AttachmentId },
  success: TicketAttachment.Download,
  error,
});

/** Every command and query of `Tickets`, but `openAsGuest`, which is a customer's. */
export const StaffRpcs = RpcGroup.make(
  Rpc.make("ticket.open", { payload: Ticket.OpenInput, success: Ticket.Ticket, error }),
  Rpc.make("ticket.get", { payload: { id }, success: Ticket.Ticket, error }),
  Rpc.make("ticket.list", {
    payload: Internal.StaffList,
    success: Api.page(Ticket.Ticket),
    error,
  }),
  Rpc.make("ticket.update", {
    payload: { id, input: Ticket.UpdateInput, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.reply", {
    payload: { id, input: Ticket.ReplyInput, version },
    success: Ticket.MessageWithAttachments,
    error,
  }),
  Rpc.make("ticket.reply-as-requester", {
    payload: { id, ...Ticket.MessageInput.fields, version },
    success: Ticket.MessageWithAttachments,
    error,
  }),
  Rpc.make("ticket.rate-as-requester", {
    payload: { id, input: Ticket.RatingInput, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.add-internal-note", {
    payload: { id, ...Ticket.MessageInput.fields },
    success: Ticket.MessageWithAttachments,
    error,
  }),
  Rpc.make("ticket.assign", {
    payload: { id, assignee: Party.Account, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.unassign", { payload: { id, version }, success: Ticket.Ticket, error }),
  Rpc.make("ticket.move-to-queue", {
    payload: { id, queueId: Queue.QueueId, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.set-status", {
    payload: { id, status: Ticket.Status, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.link-article", {
    payload: { id, input: Ticket.ArticleInput, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.link-record", {
    payload: { id, input: Ticket.RecordInput, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.unlink-record", {
    payload: { id, record: Ticket.RecordInput.fields.record, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.suggest-requesters", {
    payload: { id },
    success: Schema.Array(Party.PartyId),
    error,
  }),
  Rpc.make("ticket.link-requester", {
    payload: { id, partyId: Party.PartyId, version },
    success: Ticket.Ticket,
    error,
  }),
  Rpc.make("ticket.link-verified-guest", {
    payload: { email: Ticket.Email, partyId: Party.PartyId },
    success: Schema.Array(Ticket.Ticket),
    error,
  }),
  Rpc.make("message.list", {
    payload: { ticketId: id, page: Api.PageRequest },
    success: Api.page(Ticket.MessageWithAttachments),
    error,
  }),
  attachmentGet,
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("tickets.")
  .middleware(Api.RpcContext);

/** Every command and query of `Queues` and `TicketRouting`. */
export const QueueRpcs = RpcGroup.make(
  Rpc.make("queue.create", { payload: Queue.CreateInput, success: Queue.Queue, error }),
  Rpc.make("queue.get", { payload: { id: Queue.QueueId }, success: Queue.Queue, error }),
  Rpc.make("queue.list", {
    payload: Internal.ListQueues,
    success: Api.page(Queue.Queue),
    error,
  }),
  Rpc.make("queue.update", {
    payload: { id: Queue.QueueId, input: Queue.UpdateInput, version },
    success: Queue.Queue,
    error,
  }),
  Rpc.make("queue.archive", {
    payload: { id: Queue.QueueId, version },
    success: Queue.Queue,
    error,
  }),
  Rpc.make("queue.restore", {
    payload: { id: Queue.QueueId, version },
    success: Queue.Queue,
    error,
  }),
  Rpc.make("routing.get", {
    success: Schema.OptionFromNullOr(RoutingRules.RoutingRules),
    error,
  }),
  Rpc.make("routing.configure", {
    payload: { input: RoutingRules.ConfigureInput, version },
    success: RoutingRules.RoutingRules,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("ticket-queues.")
  .middleware(Api.RpcContext);

const responseId = CannedResponse.CannedResponseId;
const Response = CannedResponse.CannedResponse;

/** Every command and query of `CannedResponses`. */
export const ResponseRpcs = RpcGroup.make(
  Rpc.make("response.create", { payload: CannedResponse.CreateInput, success: Response, error }),
  Rpc.make("response.get", { payload: { id: responseId }, success: Response, error }),
  Rpc.make("response.list", {
    payload: Internal.ResponseList,
    success: Api.page(Response),
    error,
  }),
  Rpc.make("response.update", {
    payload: { id: responseId, input: CannedResponse.UpdateInput, version },
    success: Response,
    error,
  }),
  Rpc.make("response.archive", { payload: { id: responseId, version }, success: Response, error }),
  Rpc.make("response.restore", { payload: { id: responseId, version }, success: Response, error }),
  Rpc.make("response.draft", {
    payload: { id: responseId, ...CannedResponse.DraftInput.fields },
    success: CannedResponse.Draft,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("canned-responses.")
  .middleware(Api.RpcContext);

/** Every command and query of `TicketTargets`. */
export const TargetRpcs = RpcGroup.make(
  Rpc.make("target.get", {
    success: Schema.OptionFromNullOr(ResponseTargets.ResponseTargets),
    error,
  }),
  Rpc.make("target.configure", {
    payload: { input: ResponseTargets.ConfigureInput, version },
    success: ResponseTargets.ResponseTargets,
    error,
  }),
  Rpc.make("target.apply-to-open", { success: Schema.Array(id), error }),
  Rpc.make("target.announce-due", { success: Schema.Array(id), error }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("ticket-targets.")
  .middleware(Api.RpcContext);

/** Every query of `TicketReports`. */
export const ReportRpcs = RpcGroup.make(
  Rpc.make("targets.query", {
    payload: Report.requestOf(TicketReports.Targets),
    success: Api.page(Report.rowOf(TicketReports.Targets)),
    error,
  }),
  Rpc.make("ratings.query", {
    payload: Report.requestOf(TicketReports.Ratings),
    success: Api.page(Report.rowOf(TicketReports.Ratings)),
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("ticket-reports.")
  .middleware(Api.RpcContext);

/** A customer's list: `CustomerTickets.CustomerQuery`. */
const CustomerList = Schema.Struct({
  query: Schema.Struct({
    status: Schema.optionalKey(Schema.Array(Ticket.Status)),
    organisationId: Schema.optionalKey(Party.PartyId),
    search: Schema.optionalKey(Schema.String),
    latest: Schema.optionalKey(Internal.Latest),
  }),
  page: Api.PageRequest,
});

/** Every command and query of `CustomerTickets`, and a guest's form. */
export const CustomerRpcs = RpcGroup.make(
  Rpc.make("ticket.open", {
    payload: Ticket.CustomerInput,
    success: CustomerTickets.CustomerTicket,
    error,
  }),
  Rpc.make("ticket.open-as-guest", {
    payload: Ticket.GuestInput,
    success: Tickets.Receipt,
    error,
  }),
  Rpc.make("ticket.get", { payload: { id }, success: CustomerTickets.CustomerTicket, error }),
  Rpc.make("ticket.list", {
    payload: CustomerList,
    success: Api.page(CustomerTickets.CustomerTicket),
    error,
  }),
  Rpc.make("ticket.reply", {
    payload: { id, ...Ticket.MessageInput.fields },
    success: CustomerTickets.CustomerMessage,
    error,
  }),
  Rpc.make("ticket.rate", {
    payload: { id, input: Ticket.RatingInput },
    success: CustomerTickets.CustomerTicket,
    error,
  }),
  Rpc.make("message.list", {
    payload: { ticketId: id, page: Api.PageRequest },
    success: Api.page(CustomerTickets.CustomerMessage),
    error,
  }),
  attachmentGet,
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("customer-tickets.")
  .middleware(Api.RpcContext);

/** The handlers of {@link StaffRpcs}, over the `Tickets` service. */
export const layerStaff = StaffRpcs.toLayer({
  "tickets.ticket.open": (input) => Internal.asStaff((tickets) => tickets.open(input)),
  "tickets.ticket.get": ({ id: ticketId }) => Internal.asStaff((tickets) => tickets.get(ticketId)),
  "tickets.ticket.list": Internal.listTickets,
  "tickets.ticket.update": (payload) =>
    Internal.asStaff((tickets) => tickets.update(payload.id, payload.input, payload.version)),
  "tickets.ticket.reply": (payload) =>
    Internal.asStaff((tickets) => tickets.reply(payload.id, payload.input, payload.version)),
  "tickets.ticket.reply-as-requester": (payload) =>
    Internal.asStaff((tickets) =>
      tickets.replyAsRequester(
        payload.id,
        Struct.omit(payload, ["id", "version"]),
        payload.version,
      ),
    ),
  "tickets.ticket.rate-as-requester": (payload) =>
    Internal.asStaff((tickets) =>
      tickets.rateAsRequester(payload.id, payload.input, payload.version),
    ),
  "tickets.ticket.add-internal-note": (payload) =>
    Internal.asStaff((tickets) =>
      tickets.addInternalNote(payload.id, Struct.omit(payload, ["id"])),
    ),
  "tickets.ticket.assign": (payload) =>
    Internal.asStaff((tickets) => tickets.assign(payload.id, payload.assignee, payload.version)),
  "tickets.ticket.unassign": (payload) =>
    Internal.asStaff((tickets) => tickets.unassign(payload.id, payload.version)),
  "tickets.ticket.move-to-queue": (payload) =>
    Internal.asStaff((tickets) =>
      tickets.moveToQueue(payload.id, payload.queueId, payload.version),
    ),
  "tickets.ticket.set-status": (payload) =>
    Internal.asStaff((tickets) => tickets.setStatus(payload.id, payload.status, payload.version)),
  "tickets.ticket.link-article": (payload) =>
    Internal.asStaff((tickets) => tickets.linkArticle(payload.id, payload.input, payload.version)),
  "tickets.ticket.link-record": (payload) =>
    Internal.asStaff((tickets) => tickets.linkRecord(payload.id, payload.input, payload.version)),
  "tickets.ticket.unlink-record": ({ id: ticketId, record, version: expected }) =>
    Internal.asStaff((tickets) => tickets.unlinkRecord(ticketId, { record }, expected)),
  "tickets.ticket.suggest-requesters": (payload) =>
    Internal.asStaff((tickets) => tickets.suggestRequesters(payload.id)),
  "tickets.ticket.link-requester": (payload) =>
    Internal.asStaff((tickets) =>
      tickets.linkRequester(payload.id, payload.partyId, payload.version),
    ),
  "tickets.ticket.link-verified-guest": ({ email, partyId }) =>
    Internal.asStaff((tickets) => tickets.linkVerifiedGuest(email, partyId)),
  "tickets.message.list": ({ ticketId, page }) =>
    Internal.asStaff((tickets) => tickets.messages(ticketId, page)),
  "tickets.attachment.get": ({ ticketId, attachmentId }) =>
    Internal.asStaff((tickets) => tickets.attachment(ticketId, attachmentId)),
});

/** The handlers of {@link QueueRpcs}, over the `Queues` and `TicketRouting` services. */
export const layerQueues = QueueRpcs.toLayer({
  "ticket-queues.queue.create": (input) => Internal.withQueues((queues) => queues.create(input)),
  "ticket-queues.queue.get": (payload) => Internal.withQueues((queues) => queues.get(payload.id)),
  "ticket-queues.queue.list": Internal.findQueues,
  "ticket-queues.queue.update": (payload) =>
    Internal.withQueues((queues) => queues.update(payload.id, payload.input, payload.version)),
  "ticket-queues.queue.archive": (payload) =>
    Internal.withQueues((queues) => queues.archive(payload.id, payload.version)),
  "ticket-queues.queue.restore": (payload) =>
    Internal.withQueues((queues) => queues.restore(payload.id, payload.version)),
  "ticket-queues.routing.get": () => Internal.withRouting((routing) => routing.get),
  "ticket-queues.routing.configure": ({ input, version: expected }) =>
    Internal.withRouting((routing) => routing.configure(input, expected)),
});

/** The handlers of {@link ResponseRpcs}, over the `CannedResponses` service. */
export const layerResponses = ResponseRpcs.toLayer({
  "canned-responses.response.create": (input) =>
    Internal.withResponses((responses) => responses.create(input)),
  "canned-responses.response.get": (payload) =>
    Internal.withResponses((responses) => responses.get(payload.id)),
  "canned-responses.response.list": Internal.findResponses,
  "canned-responses.response.update": (payload) =>
    Internal.withResponses((responses) =>
      responses.update(payload.id, payload.input, payload.version),
    ),
  "canned-responses.response.archive": (payload) =>
    Internal.withResponses((responses) => responses.archive(payload.id, payload.version)),
  "canned-responses.response.restore": (payload) =>
    Internal.withResponses((responses) => responses.restore(payload.id, payload.version)),
  "canned-responses.response.draft": (payload) =>
    Internal.withResponses((responses) =>
      responses.draft(payload.id, Struct.omit(payload, ["id"])),
    ),
});

/** The handlers of {@link TargetRpcs}, over the `TicketTargets` service. */
export const layerTargets = TargetRpcs.toLayer({
  "ticket-targets.target.get": () => Internal.withTargets((targets) => targets.get),
  "ticket-targets.target.configure": ({ input, version: expected }) =>
    Internal.withTargets((targets) => targets.configure(input, expected)),
  "ticket-targets.target.apply-to-open": () =>
    Internal.withTargets((targets) => targets.applyToOpen),
  "ticket-targets.target.announce-due": () =>
    Internal.withTargets((targets) => targets.announceDue),
});

/** The handlers of {@link ReportRpcs}, over the `TicketReports` service. */
export const layerReports = ReportRpcs.toLayer({
  "ticket-reports.targets.query": (request) =>
    Internal.withReports((reports) => reports.targets(request)),
  "ticket-reports.ratings.query": (request) =>
    Internal.withReports((reports) => reports.ratings(request)),
});

/**
 * The handlers of {@link CustomerRpcs}, over `CustomerTickets` and, for a
 * guest's form, `Tickets`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as TicketsRpc from "@thomasfosterau/effect-biz/service/Rpc";
 *
 * // Give it the ticket services, a protocol, and an `Api.RequestContext` of your
 * // own that names the caller's principal.
 * export const HelpCentre = RpcServer.layer(TicketsRpc.CustomerRpcs).pipe(
 *   Layer.provide(TicketsRpc.layerCustomer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(TicketsRpc.CustomerRpcs.requests.has("customer-tickets.ticket.reply")); // true
 * ```
 */
export const layerCustomer = CustomerRpcs.toLayer({
  "customer-tickets.ticket.open": (input) => Internal.asCustomer((tickets) => tickets.open(input)),
  "customer-tickets.ticket.open-as-guest": (input) =>
    Internal.asStaff((tickets) => tickets.openAsGuest(input)),
  "customer-tickets.ticket.get": (payload) =>
    Internal.asCustomer((tickets) => tickets.get(payload.id)),
  "customer-tickets.ticket.list": ({ query, page }) =>
    Internal.asCustomer((tickets) => tickets.find(query, page)),
  "customer-tickets.ticket.reply": (payload) =>
    Internal.asCustomer((tickets) => tickets.reply(payload.id, Struct.omit(payload, ["id"]))),
  "customer-tickets.ticket.rate": (payload) =>
    Internal.asCustomer((tickets) => tickets.rate(payload.id, payload.input)),
  "customer-tickets.message.list": ({ ticketId, page }) =>
    Internal.asCustomer((tickets) => tickets.messages(ticketId, page)),
  "customer-tickets.attachment.get": ({ ticketId, attachmentId }) =>
    Internal.asCustomer((tickets) => tickets.attachment(ticketId, attachmentId)),
});
