/**
 * The ticket service for customers: what a help centre or a portal calls as
 * the signed-in customer.
 *
 * A provider supplies it, over {@link make}. It acts as the person the `CurrentPrincipal`'s account is linked to (the
 * party module's `linkAccount`), under the `customer-` actions of
 * `TicketAccess.actions`. It returns its own views of a ticket and its
 * messages, which have no field for an internal note, an assignee, a priority
 * or the host's extensions. A ticket the customer may not see is `NotFound`,
 * as one that does not exist is.
 *
 * @module
 */

import type * as Attachments from "../Attachments.js";
import * as BizError from "../BizError.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, validated } from "../internal/service.js";
import * as Party from "../party/Party.js";
import * as TimelineSource from "../party/TimelineSource.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as Scope from "./internal/scope.js";
import * as Ticket from "./Ticket.js";
import * as TicketAccess from "./TicketAccess.js";
import * as TicketAttachment from "./TicketAttachment.js";
import * as TicketRecords from "./TicketRecords.js";
import type * as Tickets from "./Tickets.js";

/** A ticket as its customer sees it. */
export class CustomerTicket extends Schema.Class<CustomerTicket, { readonly brand: unique symbol }>(
  "@effect-biz/service/CustomerTickets/CustomerTicket",
)({
  /** The ticket's id. */
  id: Ticket.TicketId,
  /** The number to quote. */
  number: NumberSequence.DocumentNumber,
  /** What it is about. */
  subject: Ticket.Ticket.fields.subject,
  /** The host's own grouping. */
  category: Ticket.Ticket.fields.category,
  /** How far it has got. */
  status: Ticket.Status,
  /** The party that asked. */
  requesterId: Schema.OptionFromNullOr(Party.PartyId),
  /** The organisation it was asked for. */
  organisationId: Schema.OptionFromNullOr(Party.PartyId),
  /** The articles on it. */
  articles: Schema.Array(Ticket.ArticleLink),
  /** The records it is about that they may see (`./TicketRecords`). */
  records: Schema.Array(TimelineSource.RecordRef),
  /** What the requester thought of the help, if they have said. */
  rating: Schema.OptionFromNullOr(Ticket.Rating),
  /** When it was opened. */
  openedAt: Schema.DateTimeUtcFromString,
  /** When either side last wrote to the other. */
  lastMessageAt: Schema.DateTimeUtcFromString,
}) {}

/** A message as the customer sees it: of staff, only that it was staff. */
export class CustomerMessage extends Schema.Class<
  CustomerMessage,
  { readonly brand: unique symbol }
>("@effect-biz/service/CustomerTickets/CustomerMessage")({
  /** The message's id. */
  id: Ticket.TicketMessageId,
  /** Which side wrote it. */
  by: Ticket.Side,
  /** What it says. */
  body: Ticket.TicketMessage.fields.body,
  /** The files sent with it. */
  attachments: Ticket.MessageWithAttachments.fields.attachments,
  /** When it was written. */
  sentAt: Schema.DateTimeUtcFromString,
}) {}

/** What a customer's list may be narrowed and sorted by. */
export interface CustomerQuery {
  /** Tickets at one of these statuses. */
  readonly status?: ReadonlyArray<Ticket.Status>;
  /** Tickets asked for this organisation. */
  readonly organisationId?: Party.PartyId;
  /** Text in the subject. */
  readonly search?: string;
  /** The most recently answered first (the default), or the most recently opened. */
  readonly latest?: "answered" | "opened";
}

/** The customer ticket service's shape. */
export interface Service {
  /**
   * Opens a ticket as the customer. An account linked to nobody is
   * `service.no-linked-party`, where the host's policies let it get so far;
   * an organisation they are not a contact of is `service.not-a-contact`.
   */
  readonly open: (
    input: Ticket.CustomerInput,
  ) => Effect.Effect<CustomerTicket, Tickets.OpenError, Tickets.OpenContext>;
  /** One of the tickets they may see. */
  readonly get: (
    id: Ticket.TicketId,
  ) => Effect.Effect<CustomerTicket, BizError.NotFound | BizError.Unavailable, Tickets.CallContext>;
  /** One page of the tickets they may see: no hidden one is counted or leaves a gap. */
  readonly find: (
    query: CustomerQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CustomerTicket>,
    BizError.ValidationError | BizError.Unavailable,
    Tickets.CallContext
  >;
  /** One page of a ticket's conversation, oldest first. */
  readonly messages: (
    id: Ticket.TicketId,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CustomerMessage>,
    BizError.NotFound | BizError.ValidationError | BizError.Unavailable,
    Tickets.CallContext
  >;
  /**
   * A file on a message they may see. Any other, one on an internal note
   * included, is `NotFound`; one whose bytes are not those sent is
   * `attachments.checksum-mismatch`.
   */
  readonly attachment: (
    id: Ticket.TicketId,
    attachmentId: Attachments.AttachmentId,
  ) => Effect.Effect<
    TicketAttachment.Download,
    BizError.NotFound | BizError.BusinessRuleViolation | BizError.Unavailable,
    Tickets.CallContext
  >;
  /**
   * Answers on a ticket, which is then open again, even if it was resolved.
   * A closed one takes no answer (`InvalidTransition`), and one they may see
   * but not answer is `Forbidden`.
   */
  readonly reply: (
    id: Ticket.TicketId,
    input: Ticket.MessageInput,
  ) => Effect.Effect<
    CustomerMessage,
    Tickets.CommandError | BizError.BusinessRuleViolation,
    Tickets.CallContext
  >;
  /**
   * Rates a resolved ticket, in place of what they gave it before. One that
   * is open or closed takes none (`InvalidTransition`), and nor does one that
   * they may see but did not ask for (`Forbidden`, or
   * `service.not-the-requester` where the host's policies let it get so far).
   */
  readonly rate: (
    id: Ticket.TicketId,
    input: Ticket.RatingInput,
  ) => Effect.Effect<
    CustomerTicket,
    Tickets.CommandError | BizError.BusinessRuleViolation,
    Tickets.CallContext
  >;
}

/**
 * The ticket service, for customers.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
 *
 * // What a portal's front page shows: the customer's tickets that wait for them.
 * const waiting = Effect.gen(function* () {
 *   const tickets = yield* CustomerTickets.CustomerTickets;
 *   const { items } = yield* tickets.find({ status: ["waiting-on-customer"] });
 *   return items.map(({ number, subject }) => `${number} ${subject}`);
 * });
 * console.log(Effect.isEffect(waiting)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class CustomerTickets extends Context.Service<CustomerTickets, Service>()(
  "@effect-biz/service/CustomerTickets/CustomerTickets",
) {}

/** What a customer asked for, of the tickets that the policies let them see. */
export interface VisibleQuery extends CustomerQuery {
  /** The policies as a filter: a ticket it does not admit is never returned, counted or paged over. */
  readonly visibleTo: Auth.ReadScope.ReadScope;
}

/**
 * What a provider writes of {@link CustomerTickets}: called with a ticket's
 * id only once the customer may see the ticket. It never returns an internal
 * note, or a file on one. It returns every record of a ticket: {@link make}
 * leaves out those that the customer may not see.
 */
export interface Implementation extends Omit<Service, "find"> {
  /** One page of the tickets that `visibleTo` admits. */
  readonly find: (query: VisibleQuery, request?: Page.Request) => ReturnType<Service["find"]>;
}

/** What {@link make} takes. */
export interface Options {
  /**
   * The policies that say which tickets a customer reads:
   * `TicketAccess.policies` by default. They are compiled into the filter of
   * `find`, so give every policy of the `Authorizer` that names
   * `ticket:customer-read`, or a list and a single read will disagree. One
   * that cannot be compiled (it reads something of the ticket a filter
   * cannot) is a defect.
   */
  readonly policies?: ReadonlyArray<Auth.Policy.DeclarativePolicy>;
}

/**
 * The service over a provider's implementation: it checks the input, the
 * files (`TicketAttachment.Rules`) and the caller first, and answers for a
 * ticket the customer may not see as for one that is not there.
 *
 * It needs the `EntityResolver` that the `Authorizer` was given, whose `User`
 * (or whatever the host calls an account) is the party module's
 * `PartyAccess.resolver`, and whose `Ticket` is the provider's.
 */
export const make = (
  provider: Implementation,
  { policies = TicketAccess.policies }: Options = {},
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer | Auth.Authorizer.EntityResolver> =>
  Effect.gen(function* () {
    const authorize = authorizing(
      yield* Effect.service(Auth.Authorizer.Authorizer),
      TicketAccess.actions,
    );
    const resolver = yield* Effect.service(Auth.Authorizer.EntityResolver);
    const rules = yield* Effect.service(TicketAttachment.Rules);
    const readAction = Auth.Entity.ref("Action", TicketAccess.actions.action("customer-read"));

    /** Refuses a ticket the customer may not see as one that is not there. */
    const see = (id: Ticket.TicketId) =>
      authorize("customer-read", id).pipe(
        Effect.catchTag("Forbidden", () =>
          Effect.fail(new BizError.NotFound({ entity: Ticket.ENTITY, id })),
        ),
      );

    /** The tickets the customer may see, as a filter. */
    const visible = Effect.fn("CustomerTickets.visible")(function* () {
      const principal = yield* Effect.service(Auth.Authorizer.CurrentPrincipal);
      const known = yield* resolver
        .resolve([principal])
        .pipe(Effect.mapError(() => new BizError.Unavailable({ service: "EntityResolver" })));
      const compiled = Auth.ReadScope.compile(policies, Scope.binding, {
        principal,
        action: readAction,
        slice: Auth.Entity.slice(known),
      });
      return yield* Match.valueTags(compiled, {
        Exact: ({ scope }) => Effect.succeed(scope),
        Inexact: ({ reasons }) =>
          Effect.die(`A customer's tickets cannot be listed: ${reasons.join("; ")}`),
      });
    });

    const visibleRecords = yield* Effect.service(TicketRecords.Visible);

    /** The tickets without the records that the customer may not see. */
    const showing = Effect.fnUntraced(function* (tickets: ReadonlyArray<CustomerTicket>) {
      const named = Array.dedupe(Array.flatMap(tickets, ({ records }) => records));
      const shown = Array.isReadonlyArrayNonEmpty(named) ? yield* visibleRecords(named) : [];

      return Array.map(
        tickets,
        (ticket) =>
          new CustomerTicket({
            ...fieldsOf(ticket),
            records: Array.filter(ticket.records, (record) =>
              Array.some(shown, Equal.equals(record)),
            ),
          }),
      );
    });
    const showingOne = (ticket: CustomerTicket) =>
      Effect.map(showing([ticket]), ([shown = ticket]) => shown);

    return {
      open: Effect.fn("CustomerTickets.open")(function* (raw) {
        const input = yield* validated(Ticket.CustomerInput, raw);
        yield* TicketAttachment.check(rules.customer, input.attachments);
        yield* authorize("customer-open", "*");
        return yield* Effect.flatMap(provider.open(input), showingOne);
      }),
      get: Effect.fn("CustomerTickets.get")(function* (id) {
        yield* see(id);
        return yield* Effect.flatMap(provider.get(id), showingOne);
      }),
      find: Effect.fn("CustomerTickets.find")(function* (query, request) {
        const { items, nextCursor } = yield* provider.find(
          { ...query, visibleTo: yield* visible() },
          request,
        );

        return { items: yield* showing(items), nextCursor };
      }),
      messages: Effect.fn("CustomerTickets.messages")(function* (id, request) {
        yield* see(id);
        return yield* provider.messages(id, request);
      }),
      attachment: Effect.fn("CustomerTickets.attachment")(function* (id, attachmentId) {
        yield* see(id);
        return yield* provider.attachment(id, attachmentId);
      }),
      reply: Effect.fn("CustomerTickets.reply")(function* (id, raw) {
        const input = yield* validated(Ticket.MessageInput, raw);
        yield* TicketAttachment.check(rules.customer, input.attachments);
        yield* see(id);
        yield* authorize("customer-reply", id);
        return yield* provider.reply(id, input);
      }),
      rate: Effect.fn("CustomerTickets.rate")(function* (id, raw) {
        const input = yield* validated(Ticket.RatingInput, raw);
        yield* see(id);
        yield* authorize("customer-rate", id);
        return yield* Effect.flatMap(provider.rate(id, input), showingOne);
      }),
    };
  });
