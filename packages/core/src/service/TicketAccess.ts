/**
 * Who may see a ticket: the actions this module authorises, and ready-made
 * policies for customers. A policy may read a ticket's `requester` and
 * `organisation` (parties), `assignee`, `queue`, `status`, `channel` and `priority`,
 * through the resolver that the ticket's provider supplies.
 *
 * The policies grant a customer the tickets they asked for, and an
 * organisation's manager all of that organisation's. They read what the party
 * package's `PartyAccess.resolver` says of the customer's account. A host
 * gives them to its `Authorizer` with its own for staff, or replaces them.
 *
 * See {@link policies} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Scope from "./internal/scope.js";
import * as Ticket from "./Ticket.js";

/** The verbs of {@link actions}: staff's and the host's own, then those a customer is granted. */
export type Verb =
  | "open"
  | "open-as-guest"
  | "update"
  | "read"
  | "list"
  | "reply"
  | "reply-as-requester"
  | "rate-as-requester"
  | "note"
  | "assign"
  | "move-to-queue"
  | "set-status"
  | "link-article"
  | "link-record"
  | "link-requester"
  | "link-verified-guest"
  | "customer-open"
  | "customer-read"
  | "customer-reply"
  | "customer-rate";

/**
 * The actions `./Tickets` and `./CustomerTickets` authorise, for the host's
 * `AuthorizationModel`. The `customer-` ones are `./CustomerTickets`'; grant
 * a customer no other, since `ticket:read` shows internal notes. They are on
 * the ticket (`Ticket::"<id>"`), but for those that open one, `ticket:list`
 * and `ticket:link-verified-guest`, which are on `Ticket::"*"`.
 */
export const actions: Authorization.Catalogue<"ticket", Verb> = Authorization.catalogue({
  resource: "ticket",
  entityType: Ticket.ENTITY,
  verbs: [
    "open",
    "open-as-guest",
    "update",
    "read",
    "list",
    "reply",
    "reply-as-requester",
    "rate-as-requester",
    "note",
    "assign",
    "move-to-queue",
    "set-status",
    "link-article",
    "link-record",
    "link-requester",
    "link-verified-guest",
    "customer-open",
    "customer-read",
    "customer-reply",
    "customer-rate",
  ],
  declaration: Scope.declaration,
});

const { attr, contains, eq, has, and } = Auth.Condition;

/** A permit of one action on tickets, for principals that are not system processes. */
const permit = (id: string, verb: Verb, when: Auth.Condition.Condition) =>
  Auth.Policy.permit({
    id: `effect-biz/service:${id}`,
    action: Auth.Policy.eq(Auth.Entity.ref("Action", actions.action(verb))),
    resource: Auth.Policy.isType(Ticket.ENTITY),
    when,
  });

const isRequester = and(
  has("principal", "party"),
  has("resource", "requester"),
  eq(attr("resource", "requester"), attr("principal", "party")),
);

const isManager = and(
  has("principal", "managerOf"),
  has("resource", "organisation"),
  contains(attr("principal", "managerOf"), attr("resource", "organisation")),
);

/**
 * The ready-made rules for customers. An account linked to a person opens
 * tickets as them, and reads, answers and rates those they asked for; a manager of
 * an organisation reads all that were asked for it. Nothing here is for
 * staff: their access is the host's to write.
 *
 * Give the same list to the `Authorizer` and to `CustomerTickets.make`,
 * which compiles it into the filter of a customer's list.
 *
 * @example
 * ```ts
 * import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
 *
 * console.log(TicketAccess.policies.map(({ id }) => id));
 * // ["effect-biz/service:customer-opens", "effect-biz/service:requester-reads",
 * //  "effect-biz/service:requester-replies", "effect-biz/service:requester-rates",
 * //  "effect-biz/service:manager-reads"]
 * ```
 */
export const policies: ReadonlyArray<Auth.Policy.DeclarativePolicy> = [
  permit("customer-opens", "customer-open", has("principal", "party")),
  permit("requester-reads", "customer-read", isRequester),
  permit("requester-replies", "customer-reply", isRequester),
  permit("requester-rates", "customer-rate", isRequester),
  permit("manager-reads", "customer-read", isManager),
];
