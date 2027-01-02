/**
 * The ticket service for staff and for the host itself: every command that
 * changes a ticket, and the reads that show all of it.
 *
 * A provider supplies it, over {@link make}, which validates the input and
 * asks effect-auth's `Authorizer` whether the `CurrentPrincipal` may (one of
 * `TicketAccess.actions`). What a command changes is stored with its event
 * (`./TicketEvent`), or not at all. A command on a stored ticket takes the
 * version the caller loaded as its last argument, where it has one; when the
 * ticket has moved on since, it is `ConcurrencyConflict`.
 *
 * A command that writes a message takes the files sent with it, within what
 * `TicketAttachment.Rules` lets its sender give.
 *
 * What a customer may do is `./CustomerTickets`: the reads here include
 * internal notes.
 *
 * @module
 */

import type * as Actor from "../Actor.js";
import type * as Attachments from "../Attachments.js";
import * as BizError from "../BizError.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Tenancy from "../Tenancy.js";
import { authorizing, validated } from "../internal/service.js";
import * as Party from "../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as Queue from "./Queue.js";
import * as Ticket from "./Ticket.js";
import * as TicketAccess from "./TicketAccess.js";
import * as TicketAttachment from "./TicketAttachment.js";

/** What every call runs under: the tenant, the actor its audit fields name, and the principal it is authorised as. */
export type CallContext =
  | Tenancy.TenantContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** What opening a ticket runs under: the company it is asked of too, which numbers it. */
export type OpenContext = CallContext | Tenancy.CompanyContext;

/** What a read fails with. */
export type ReadError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound;

/** What a command on a stored ticket fails with. */
export type CommandError = ReadError | BizError.ConcurrencyConflict | BizError.InvalidTransition;

/** What opening a ticket fails with. */
export type OpenError = ReadError | BizError.ConcurrencyConflict | BizError.BusinessRuleViolation;

/** What a guest is told of the ticket they opened: the same whoever they are. */
export class Receipt extends Schema.Class<Receipt, { readonly brand: unique symbol }>(
  "@effect-biz/service/Tickets/Receipt",
)({
  /** The ticket's id. Knowing it gives no access to the ticket. */
  ticketId: Ticket.TicketId,
  /** The number to quote. */
  number: NumberSequence.DocumentNumber,
}) {}

/** The ticket service's shape. */
export interface Service {
  /**
   * Opens a ticket for a party, numbered from the current company's
   * `Ticket.DOCUMENT_TYPE` sequence. A party the tenant does not have, or a
   * company with no such sequence, is `NotFound`; an `organisationId` that is
   * a person is `service.not-an-organisation`.
   */
  readonly open: (input: Ticket.OpenInput) => Effect.Effect<Ticket.Ticket, OpenError, OpenContext>;
  /**
   * Opens a ticket for someone with no account. The current principal is the
   * host's own form (`Auth.System.ref("contact-form")`), never a user made up
   * for the guest. No party is looked up, so nothing here tells whether the
   * address is known; {@link Service.suggestRequesters} tells staff.
   */
  readonly openAsGuest: (
    input: Ticket.GuestInput,
  ) => Effect.Effect<Receipt, OpenError, OpenContext>;
  /** The ticket with this id, archived or not. */
  readonly get: (id: Ticket.TicketId) => Effect.Effect<Ticket.Ticket, ReadError, CallContext>;
  /** One page of the tickets that match. */
  readonly find: (
    query: Ticket.TicketQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Ticket.Ticket>, ReadError, CallContext>;
  /** One page of a ticket's messages with their files, oldest first, internal notes included. */
  readonly messages: (
    id: Ticket.TicketId,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Ticket.MessageWithAttachments>, ReadError, CallContext>;
  /**
   * A file on one of a ticket's messages, internal notes included. One that
   * is not on this ticket, or was erased, is `NotFound`; one whose bytes are
   * not those sent is `attachments.checksum-mismatch`.
   */
  readonly attachment: (
    id: Ticket.TicketId,
    attachmentId: Attachments.AttachmentId,
  ) => Effect.Effect<
    TicketAttachment.Download,
    ReadError | BizError.BusinessRuleViolation,
    CallContext
  >;
  /** Changes the fields given, at any status. */
  readonly update: (
    id: Ticket.TicketId,
    input: Ticket.UpdateInput,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /**
   * Answers the customer as the current principal. The ticket then waits on
   * them, unless it is resolved, which it stays.
   */
  readonly reply: (
    id: Ticket.TicketId,
    input: Ticket.ReplyInput,
    version?: number,
  ) => Effect.Effect<Ticket.MessageWithAttachments, CommandError, CallContext>;
  /**
   * Records what the requester wrote elsewhere, such as an email the host
   * received: the ticket is open again, even if it was resolved. The host
   * vouches for who wrote it. A file a customer may not send refuses the
   * whole message, so leave it out first (`TicketAttachment.check`).
   */
  readonly replyAsRequester: (
    id: Ticket.TicketId,
    input: Ticket.MessageInput,
    version?: number,
  ) => Effect.Effect<Ticket.MessageWithAttachments, CommandError, CallContext>;
  /**
   * Records how the requester, such as a guest who was sent a form, rates a
   * resolved ticket, in place of what they gave before. The host vouches for
   * who rated it: grant `ticket:rate-as-requester` to its form, not to staff.
   */
  readonly rateAsRequester: (
    id: Ticket.TicketId,
    input: Ticket.RatingInput,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /** Adds a note for staff, at any status. No customer read returns it. */
  readonly addInternalNote: (
    id: Ticket.TicketId,
    input: Ticket.MessageInput,
  ) => Effect.Effect<Ticket.MessageWithAttachments, CommandError, CallContext>;
  /** Gives the ticket to a staff account. */
  readonly assign: (
    id: Ticket.TicketId,
    assignee: Party.Account,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /** Takes the ticket from whoever has it. */
  readonly unassign: (
    id: Ticket.TicketId,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /**
   * Moves the ticket to an active queue of its company, where no rule moves
   * it again. Whoever has it keeps it when they are a member there, or when
   * the ticket is resolved or closed; otherwise the queue gives it to
   * somebody, or to nobody, as it does a new one.
   */
  readonly moveToQueue: (
    id: Ticket.TicketId,
    queueId: Queue.QueueId,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /** Sets the status; one `Ticket.isOpenTo` refuses is `InvalidTransition`. */
  readonly setStatus: (
    id: Ticket.TicketId,
    status: Ticket.Status,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /**
   * Puts an article on the ticket, where the customer sees it. With a
   * `messageId`, the message is one of this ticket's and no internal note
   * (`service.article-on-note`).
   */
  readonly linkArticle: (
    id: Ticket.TicketId,
    input: Ticket.ArticleInput,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /**
   * Puts a record on a ticket, such as the order it is about. It is a
   * reference: nothing looks the record up. The customer sees it only where
   * the host says that they may (`./TicketRecords`).
   */
  readonly linkRecord: (
    id: Ticket.TicketId,
    input: Ticket.RecordInput,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError, CallContext>;
  /** Takes a record off a ticket. One that was started from it stays (`service.record-started`). */
  readonly unlinkRecord: (
    id: Ticket.TicketId,
    input: Pick<Ticket.RecordInput, "record">,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /**
   * The parties with a guest's email address, for staff to choose from. An
   * address proves nothing, so nothing links them by itself. Empty once the
   * ticket has a party.
   */
  readonly suggestRequesters: (
    id: Ticket.TicketId,
  ) => Effect.Effect<ReadonlyArray<Party.PartyId>, ReadError, CallContext>;
  /**
   * Links a guest's ticket to a party, who can then follow it; its messages
   * stay. A ticket linked by mistake can be linked again to another. One a
   * party opened is `service.requester-fixed`.
   */
  readonly linkRequester: (
    id: Ticket.TicketId,
    partyId: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Ticket.Ticket, CommandError | BizError.BusinessRuleViolation, CallContext>;
  /**
   * Links every unlinked ticket a guest opened with this address to a party.
   * Call it only once the host has confirmed that the party controls the
   * address: it gives them those tickets. Each is its own transaction, so
   * after a failure call it again for the rest.
   */
  readonly linkVerifiedGuest: (
    email: string,
    partyId: Party.PartyId,
  ) => Effect.Effect<
    ReadonlyArray<Ticket.Ticket>,
    CommandError | BizError.BusinessRuleViolation,
    CallContext
  >;
}

/**
 * The ticket service, for staff and the host.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
 *
 * // A contact form's request, from somebody with no account.
 * const ask = Effect.gen(function* () {
 *   const tickets = yield* Tickets.Tickets;
 *   const { number } = yield* tickets.openAsGuest({
 *     subject: "Cannot sign in",
 *     message: "It says my password is wrong.",
 *     email: "sam@example.com",
 *   });
 *   return number;
 * });
 * console.log(Effect.isEffect(ask)); // true
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Tickets extends Context.Service<Tickets, Service>()(
  "@effect-biz/service/Tickets/Tickets",
) {}

/**
 * What a provider writes of {@link Tickets}. It reads the `CurrentPrincipal`,
 * who is the author of what staff write.
 */
export type Implementation = Service;

const RecordToUnlink = Schema.Struct(Struct.pick(Ticket.RecordInput.fields, ["record"]));

/**
 * The service over a provider's implementation: it checks the input, the
 * files (`TicketAttachment.Rules`) and the caller first.
 */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.gen(function* () {
    const authorize = authorizing(
      yield* Effect.service(Auth.Authorizer.Authorizer),
      TicketAccess.actions,
    );
    const rules = yield* Effect.service(TicketAttachment.Rules);

    return {
      open: Effect.fn("Tickets.open")(function* (raw) {
        const input = yield* validated(Ticket.OpenInput, raw);
        yield* TicketAttachment.check(rules.staff, input.attachments);
        yield* authorize("open", "*");
        return yield* provider.open(input);
      }),
      openAsGuest: Effect.fn("Tickets.openAsGuest")(function* (raw) {
        const input = yield* validated(Ticket.GuestInput, raw);
        yield* TicketAttachment.check(rules.guest, input.attachments);
        yield* authorize("open-as-guest", "*");
        return yield* provider.openAsGuest(input);
      }),
      get: Effect.fn("Tickets.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Tickets.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      messages: Effect.fn("Tickets.messages")(function* (id, request) {
        yield* authorize("read", id);
        return yield* provider.messages(id, request);
      }),
      attachment: Effect.fn("Tickets.attachment")(function* (id, attachmentId) {
        yield* authorize("read", id);
        return yield* provider.attachment(id, attachmentId);
      }),
      update: Effect.fn("Tickets.update")(function* (id, raw, version) {
        const input = yield* validated(Ticket.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      reply: Effect.fn("Tickets.reply")(function* (id, raw, version) {
        const input = yield* validated(Ticket.ReplyInput, raw);
        yield* TicketAttachment.check(rules.staff, input.attachments);
        yield* authorize("reply", id);
        return yield* provider.reply(id, input, version);
      }),
      replyAsRequester: Effect.fn("Tickets.replyAsRequester")(function* (id, raw, version) {
        const input = yield* validated(Ticket.MessageInput, raw);
        yield* TicketAttachment.check(rules.customer, input.attachments);
        yield* authorize("reply-as-requester", id);
        return yield* provider.replyAsRequester(id, input, version);
      }),
      rateAsRequester: Effect.fn("Tickets.rateAsRequester")(function* (id, raw, version) {
        const input = yield* validated(Ticket.RatingInput, raw);
        yield* authorize("rate-as-requester", id);
        return yield* provider.rateAsRequester(id, input, version);
      }),
      addInternalNote: Effect.fn("Tickets.addInternalNote")(function* (id, raw) {
        const input = yield* validated(Ticket.MessageInput, raw);
        yield* TicketAttachment.check(rules.staff, input.attachments);
        yield* authorize("note", id);
        return yield* provider.addInternalNote(id, input);
      }),
      assign: Effect.fn("Tickets.assign")(function* (id, raw, version) {
        const assignee = yield* validated(Party.Account, raw);
        yield* authorize("assign", id);
        return yield* provider.assign(id, assignee, version);
      }),
      unassign: Effect.fn("Tickets.unassign")(function* (id, version) {
        yield* authorize("assign", id);
        return yield* provider.unassign(id, version);
      }),
      moveToQueue: Effect.fn("Tickets.moveToQueue")(function* (id, queueId, version) {
        yield* authorize("move-to-queue", id);
        return yield* provider.moveToQueue(id, queueId, version);
      }),
      setStatus: Effect.fn("Tickets.setStatus")(function* (id, raw, version) {
        const status = yield* validated(Ticket.Status, raw);
        yield* authorize("set-status", id);
        return yield* provider.setStatus(id, status, version);
      }),
      linkArticle: Effect.fn("Tickets.linkArticle")(function* (id, raw, version) {
        const input = yield* validated(Ticket.ArticleInput, raw);
        yield* authorize("link-article", id);
        return yield* provider.linkArticle(id, input, version);
      }),
      linkRecord: Effect.fn("Tickets.linkRecord")(function* (id, raw, version) {
        const input = yield* validated(Ticket.RecordInput, raw);
        yield* authorize("link-record", id);
        return yield* provider.linkRecord(id, input, version);
      }),
      unlinkRecord: Effect.fn("Tickets.unlinkRecord")(function* (id, raw, version) {
        const input = yield* validated(RecordToUnlink, raw);
        yield* authorize("link-record", id);
        return yield* provider.unlinkRecord(id, input, version);
      }),
      suggestRequesters: Effect.fn("Tickets.suggestRequesters")(function* (id) {
        yield* authorize("link-requester", id);
        return yield* provider.suggestRequesters(id);
      }),
      linkRequester: Effect.fn("Tickets.linkRequester")(function* (id, partyId, version) {
        yield* authorize("link-requester", id);
        return yield* provider.linkRequester(id, partyId, version);
      }),
      linkVerifiedGuest: Effect.fn("Tickets.linkVerifiedGuest")(function* (raw, partyId) {
        const email = yield* validated(Ticket.Email, raw);
        yield* authorize("link-verified-guest", "*");
        return yield* provider.linkVerifiedGuest(email, partyId);
      }),
    };
  });
