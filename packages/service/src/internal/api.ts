/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * command as a handler that acts as the caller's principal.
 */
import * as Api from "@thomasfosterau/effect-biz/Api";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as CustomerTickets from "../CustomerTickets.js";
import * as Ticket from "../Ticket.js";
import * as Tickets from "../Tickets.js";

/**
 * How a request is decoded: a name nobody reads is refused. A misspelt
 * condition would otherwise list everything, and a misspelt version would
 * overwrite a change the caller has not seen. Set on each group, as a schema's
 * own `parseOptions` annotation has no effect.
 */
export const requestOptions = { onExcessProperty: "error" } as const;

/** The page of a list with nothing to filter by. */
export const PageRequest = Schema.Struct({
  limit: Schema.optionalKey(Schema.Int),
  cursor: Schema.optionalKey(Page.Cursor),
});

export type PageRequest = typeof PageRequest.Type;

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
  },
  sort: ["openedAt", "lastMessageAt", "number"],
});

/** Whom the tickets of staff's list concern. */
const Concerning = Schema.Struct({
  requester: Schema.optionalKey(Party.PartyId),
  organisation: Schema.optionalKey(Party.PartyId),
  assignee: Schema.optionalKey(Party.Account),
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

/** Runs staff's list. */
export const listTickets = ({ query, page, concerning }: StaffList) =>
  asStaff((tickets) => tickets.find({ ...query, ...concerning }, page));
