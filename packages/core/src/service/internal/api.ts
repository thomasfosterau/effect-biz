/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * command as a handler that acts as the caller's principal.
 */
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Tenancy from "../../Tenancy.js";
import * as Party from "../../party/Party.js";
import * as TimelineSource from "../../party/TimelineSource.js";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as CannedResponse from "../CannedResponse.js";
import * as CannedResponses from "../CannedResponses.js";
import * as CustomerTickets from "../CustomerTickets.js";
import * as Queue from "../Queue.js";
import * as Queues from "../Queues.js";
import * as TicketRouting from "../TicketRouting.js";
import * as Ticket from "../Ticket.js";
import * as TicketReports from "../TicketReports.js";
import * as TicketTargets from "../TicketTargets.js";
import * as Tickets from "../Tickets.js";

/** What staff's list may be filtered and sorted by. */
export const ListTickets = Api.listRequest({
  filter: {
    companyId: Tenancy.CompanyId,
    number: Ticket.Ticket.fields.number,
    status: Ticket.Status,
    priority: Ticket.Priority,
    channel: Ticket.Channel,
  },
  range: {
    openedAt: Schema.DateTimeUtcFromString,
    lastMessageAt: Schema.DateTimeUtcFromString,
    dueAt: Schema.DateTimeUtcFromString,
  },
  sort: ["openedAt", "lastMessageAt", "number", "dueAt"],
});

/** Whom the tickets of staff's list concern. */
const Concerning = Schema.Struct({
  requester: Schema.optionalKey(Party.PartyId),
  organisation: Schema.optionalKey(Party.PartyId),
  assignee: Schema.optionalKey(Party.Account),
  queue: Schema.optionalKey(Queue.QueueId),
  record: Schema.optionalKey(TimelineSource.RecordRef),
  guestEmail: Schema.optionalKey(Schema.String),
});

/** Staff's list. */
export const StaffList = Schema.Struct({
  ...ListTickets.fields,
  concerning: Schema.optionalKey(Concerning),
});

export type StaffList = typeof StaffList.Type;

/** Which tickets a customer's list puts first. */
export const Latest = Schema.Literals(["answered", "opened"]);

export type Latest = typeof Latest.Type;

/** Runs a call of the staff service as the caller. */
export const asStaff = <A, E extends BizError.BizError, R>(
  call: (tickets: Tickets.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Tickets.Tickets.use(call));

/** Runs a call of the customers' service as the caller. */
export const asCustomer = <A, E extends BizError.BizError, R>(
  call: (tickets: CustomerTickets.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(CustomerTickets.CustomerTickets.use(call));

/** What a list of queues may be filtered and sorted by. */
export const ListQueues = Api.listRequest({
  filter: { companyId: Queue.Queue.fields.companyId, name: Queue.Queue.fields.name },
  range: {},
  sort: ["name"],
});

/** Runs a call of the queue service as the caller. */
export const withQueues = <A, E extends BizError.BizError, R>(
  call: (queues: Queues.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Queues.Queues.use(call));

/** Runs a list of queues. */
export const findQueues = ({ query, page }: typeof ListQueues.Type) =>
  withQueues((queues) => queues.find(query, page));

/** What a list of canned responses may be filtered and sorted by. */
export const ListResponses = Api.listRequest({
  filter: {
    companyId: CannedResponse.CannedResponse.fields.companyId,
    name: CannedResponse.CannedResponse.fields.name,
  },
  range: {},
  sort: ["name"],
});

/** A list of canned responses, for a queue or for all. */
export const ResponseList = Schema.Struct({
  ...ListResponses.fields,
  queueId: Schema.optionalKey(Queue.QueueId),
});

export type ResponseList = typeof ResponseList.Type;

/** Runs a call of the canned response service as the caller. */
export const withResponses = <A, E extends BizError.BizError, R>(
  call: (responses: CannedResponses.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(CannedResponses.CannedResponses.use(call));

/** Runs a list of canned responses. */
export const findResponses = ({ query, page, queueId }: ResponseList) =>
  withResponses((responses) =>
    responses.find({ ...query, ...(queueId !== undefined && { queue: queueId }) }, page),
  );

/** Runs a call of the routing service as the caller. */
export const withRouting = <A, E extends BizError.BizError, R>(
  call: (routing: TicketRouting.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(TicketRouting.TicketRouting.use(call));

/** Runs a call of the targets service as the caller. */
export const withTargets = <A, E extends BizError.BizError, R>(
  call: (targets: TicketTargets.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(TicketTargets.TicketTargets.use(call));

/** Runs a call of `TicketReports` as the caller. */
export const withReports = <A, E extends BizError.BizError, R>(
  call: (reports: TicketReports.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(TicketReports.TicketReports.use(call));

/** Runs staff's list. */
export const listTickets = ({ query, page, concerning }: StaffList) =>
  asStaff((tickets) => tickets.find({ ...query, ...concerning }, page));
