/**
 * Who may see a ticket: the actions this package authorises, a resolver that
 * lets a policy read a ticket, and ready-made policies for customers.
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

import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "./internal/scope.js";
import * as Ticket from "./Ticket.js";
import * as TicketRepository from "./TicketRepository.js";

/** The verbs of {@link actions}: staff's and the host's own, then those a customer is granted. */
export type Verb =
  | "open"
  | "open-as-guest"
  | "update"
  | "read"
  | "list"
  | "reply"
  | "reply-as-requester"
  | "note"
  | "assign"
  | "set-status"
  | "link-article"
  | "link-requester"
  | "link-verified-guest"
  | "customer-open"
  | "customer-read"
  | "customer-reply";

/**
 * The actions `./Tickets` and `./CustomerTickets` authorise, for the host's
 * `AuthorizationModel`. The `customer-` ones are `./CustomerTickets`'; grant
 * a customer no other, since `ticket:read` shows internal notes. All but two
 * are on the ticket (`Ticket::"<id>"`, the new one's for those that open
 * it): `ticket:list` and `ticket:link-verified-guest` are on `Ticket::"*"`.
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
    "note",
    "assign",
    "set-status",
    "link-article",
    "link-requester",
    "link-verified-guest",
    "customer-open",
    "customer-read",
    "customer-reply",
  ],
  declaration: Scope.declaration,
});

const { attr, contains, eq, has, and } = Auth.Condition;

/** A permit of one action on tickets, for principals that are not system processes. */
const permit = (id: string, verb: Verb, when: Auth.Condition.Condition) =>
  Auth.Policy.permit({
    id: `effect-biz-service:${id}`,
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
 * tickets as them, and reads and answers those they asked for; a manager of
 * an organisation reads all that were asked for it. Nothing here is for
 * staff: their access is the host's to write.
 *
 * Give the same list to the `Authorizer` and to `CustomerTickets.layer`,
 * which compiles it into the filter of a customer's list.
 *
 * @example
 * ```ts
 * import * as TicketAccess from "@thomasfosterau/effect-biz-service/TicketAccess";
 *
 * console.log(TicketAccess.policies.map(({ id }) => id));
 * // ["effect-biz-service:customer-opens", "effect-biz-service:requester-reads",
 * //  "effect-biz-service:requester-replies", "effect-biz-service:manager-reads"]
 * ```
 */
export const policies: ReadonlyArray<Auth.Policy.DeclarativePolicy> = [
  permit("customer-opens", "customer-open", has("principal", "party")),
  permit("requester-reads", "customer-read", isRequester),
  permit("requester-replies", "customer-reply", isRequester),
  permit("manager-reads", "customer-read", isManager),
];

const isTicketId = Schema.is(Ticket.TicketId);

/** The tenant a decision is made under. effect-auth's resolver declares no requirements, so its absence is a failure. */
const currentTenant = Effect.flatMap(Effect.serviceOption(Tenancy.TenantContext), (context) =>
  Effect.fromOption(
    context,
    () => new Auth.Errors.AuthError({ message: "A ticket is resolved under a tenant" }),
  ),
);

/**
 * An effect-auth resolver for tickets, for `Authorization.composeResolvers`:
 * `{ Ticket: yield* TicketAccess.resolver }`. A policy may read a ticket's
 * `requester` and `organisation` (parties), `assignee`, `status`, `channel`
 * and `priority`.
 */
export const resolver: Effect.Effect<
  Authorization.Resolver,
  never,
  TicketRepository.TicketRepository
> = Effect.map(Effect.service(TicketRepository.TicketRepository), (tickets) => ({
  resolve: Effect.fn("TicketAccess.resolve")(function* (refs) {
    const tenant = yield* currentTenant;
    // `Ticket::"*"`, which a list is authorised on, is no ticket.
    const ids = Arr.getSomes(Arr.map(refs, ({ id }) => Option.liftPredicate(id, isTicketId)));
    const found = yield* tickets.getMany(ids).pipe(
      Effect.provideService(Tenancy.TenantContext, tenant),
      Effect.mapError(
        () =>
          new Auth.Errors.AuthError({ message: "The tickets could not be read to resolve one" }),
      ),
    );
    return Arr.map(found, Scope.entityOf);
  }),
}));
