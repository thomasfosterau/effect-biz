/**
 * The persistence ports for tickets and their messages, and their in-memory
 * layer.
 *
 * `./Tickets` and `./CustomerTickets` are how a host uses a ticket: a
 * repository checks no policy, and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import type * as Entity from "../Entity.js";
import * as Memory from "../Memory.js";
import type * as Page from "../Page.js";
import * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import type * as Party from "../party/Party.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Commands from "./internal/commands.js";
import * as Scope from "./internal/scope.js";
import * as Ticket from "./Ticket.js";

/**
 * A query over tickets: core's `Query` (`eq: { number }`, `eq: { status }`),
 * whose `search` matches the subject, and conditions on who a ticket
 * concerns. All must hold.
 */
export interface TicketQuery extends Query.Query<Ticket.Ticket> {
  /** Tickets this party asked for. */
  readonly requester?: Party.PartyId;
  /** Tickets asked for this organisation. */
  readonly organisation?: Party.PartyId;
  /** Tickets any of these parties asked for, or that were asked for one of them. */
  readonly parties?: ReadonlyArray<Party.PartyId>;
  /** Tickets this staff account answers. */
  readonly assignee?: Party.Account;
  /** Tickets a guest with this email address opened, in any case, that nobody has linked. */
  readonly guestEmail?: string;
  /** Only the tickets this read scope admits: how a customer's list is kept to their own. */
  readonly visibleTo?: Auth.ReadScope.ReadScope;
}

/** Whether every condition given holds of its value. */
const holds = <A>(condition: Option.Option<A>, test: (value: A) => boolean): boolean =>
  Option.match(condition, { onNone: () => true, onSome: test });

const hasGuestEmail = (requester: Ticket.Requester, email: string): boolean =>
  Match.valueTags(requester, {
    PartyRequester: () => false,
    GuestRequester: ({ guest }) => guest.email.toLowerCase() === email.trim().toLowerCase(),
  });

/**
 * Whether a ticket meets the conditions a {@link TicketQuery} adds to core's
 * `Query`. What every implementation's `find` must agree with.
 */
export const matches = (ticket: Ticket.Ticket, query: TicketQuery): boolean =>
  holds(Option.fromUndefinedOr(query.requester), (id) =>
    Option.contains(Ticket.requesterPartyId(ticket.requester), id),
  ) &&
  holds(Option.fromUndefinedOr(query.organisation), (id) =>
    Option.contains(ticket.organisationId, id),
  ) &&
  holds(Option.fromUndefinedOr(query.parties), (ids) =>
    Array.some(
      Array.getSomes([Ticket.requesterPartyId(ticket.requester), ticket.organisationId]),
      (id) => ids.includes(id),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.assignee), ({ type, id }) =>
    Option.exists(ticket.assignee, (each) => each.type === type && each.id === id),
  ) &&
  holds(Option.fromUndefinedOr(query.guestEmail), (email) =>
    hasGuestEmail(ticket.requester, email),
  ) &&
  holds(Option.fromUndefinedOr(query.visibleTo), (scope) => Scope.admits(scope, ticket));

/** The writes of a ticket's repository, its own commands included. */
type Writes =
  typeof Commands.entity extends Entity.Entity<infer A, infer K, infer T, infer Event>
    ? Entity.Repository<A, K, T, Event>
    : never;

/** The shape of {@link TicketRepository}. */
export interface Port
  extends Omit<Repository.Port<Ticket.Ticket, Ticket.TicketId>, "find" | keyof Writes>, Writes {
  /** One page of the tenant's tickets that match the query. */
  readonly find: (
    query: TicketQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Ticket.Ticket, Ticket.TicketId>["find"]>;
}

/** The persistence port for tickets, scoped to the current tenant. */
export class TicketRepository extends Context.Service<TicketRepository, Port>()(
  "@effect-biz/service/TicketRepository/TicketRepository",
) {}

/** The shape of {@link MessageRepository}: a message is stored once and never changes. */
export type MessagePort = Pick<
  Repository.Port<Ticket.TicketMessage, Ticket.TicketMessageId>,
  "get" | "find" | "insert"
>;

/** The persistence port for tickets' messages, scoped to the current tenant. */
export class MessageRepository extends Context.Service<MessageRepository, MessagePort>()(
  "@effect-biz/service/TicketRepository/MessageRepository",
) {}

/** A ticket as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/** A message as an effect-domain type and aggregate, for the layers that store it. */
export const messageEntity = Commands.messageEntity;

const ticketsMemory = Layer.effect(
  TicketRepository,
  Effect.map(Memory.makeStore<Ticket.TicketId, Ticket.Ticket>(), (store) =>
    TicketRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Array.filter(HashMap.toValues(rows), (ticket) => matches(ticket, query)),
              query,
              request,
              { searchable: ["subject"] },
            ),
          ),
        ),
    }),
  ),
);

const messagesMemory = Layer.effect(
  MessageRepository,
  Effect.map(Memory.makeStore<Ticket.TicketMessageId, Ticket.TicketMessage>(), (store) =>
    MessageRepository.of(Memory.repository(store, messageEntity)),
  ),
);

/**
 * In-memory repositories of tickets and messages, for tests and embedded
 * hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
 *
 * const program = Effect.gen(function* () {
 *   const tickets = yield* TicketRepository.TicketRepository;
 *   return (yield* tickets.find({ eq: { status: "open" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(TicketRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<TicketRepository | MessageRepository> = Layer.merge(
  ticketsMemory,
  messagesMemory,
);
