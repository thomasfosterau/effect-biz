/**
 * The ticket service for staff and for the host itself: every command that
 * changes a ticket, and the reads that show all of it.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` whether
 * the `CurrentPrincipal` may (one of `TicketAccess.actions`), then loads,
 * decides and commits in one unit of work, recording its event
 * (`./TicketEvent`) in the same batch. A command on a stored ticket takes the
 * version the caller loaded as its last argument, where it has one; when the
 * ticket has moved on since, it is `ConcurrencyConflict`.
 *
 * A command that writes a message takes the files sent with it, within what
 * `TicketAttachment.Rules` lets its sender give.
 *
 * What a customer may do is `./CustomerTickets`: the reads here include
 * internal notes.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Attachments from "../Attachments.js";
import * as BizError from "../BizError.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Tenancy from "../Tenancy.js";
import * as Party from "../party/Party.js";
import * as PartyRepository from "../party/PartyRepository.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Commands from "./internal/commands.js";
import * as Desk from "./internal/desk.js";
import * as Ticket from "./Ticket.js";
import type * as TicketAttachment from "./TicketAttachment.js";
import type * as TicketRepository from "./TicketRepository.js";

/** What every call runs under: the tenant, the actor its audit fields name, and the principal it is authorised as. */
export type CallContext = Desk.CallContext;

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
    query: TicketRepository.TicketQuery,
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
 * @effect-expect-leaking CurrentPrincipal
 */
export class Tickets extends Context.Service<Tickets, Service>()(
  "@effect-biz/service/Tickets/Tickets",
) {}

const serviceOf = (dependencies: Effect.Success<typeof Desk.dependencies>): Service => {
  const { tickets, messages, parties, registry } = dependencies;
  const desk = Desk.deskOf(dependencies);

  /** One command that no business rule refuses, authorised and in its own transaction. */
  const change = (
    verb: Parameters<typeof desk.authorize>[0],
    id: Ticket.TicketId,
    command: Commands.Command,
    version?: number,
  ) =>
    Effect.andThen(
      desk.authorize(verb, id),
      desk.transact(desk.execute(id, command, version)),
    ).pipe(Effect.catchTag("BusinessRuleViolation", Effect.die));

  /** Links a ticket to a party of the tenant; the caller has authorised it. */
  const link = (id: Ticket.TicketId, partyId: Party.PartyId, version?: number) =>
    desk.transact(
      Effect.flatMap(PartyRepository.survivorOf(parties, partyId), (party) =>
        desk.execute(id, new Commands.LinkRequester({ partyId: party.id }), version),
      ),
    );

  /** Every unlinked ticket a guest with this address opened. */
  const guestTickets = (
    guestEmail: string,
    request: Page.Request = {},
  ): Effect.Effect<
    ReadonlyArray<Ticket.Ticket>,
    Effect.Error<ReturnType<typeof tickets.find>>,
    Tenancy.TenantContext
  > =>
    Effect.flatMap(tickets.find({ guestEmail }, request), ({ items, nextCursor }) =>
      Option.match(nextCursor, {
        onNone: () => Effect.succeed(items),
        onSome: (cursor) =>
          Effect.map(guestTickets(guestEmail, { cursor }), Array.prependAll(items)),
      }),
    );

  return {
    open: Effect.fn("Tickets.open")(function* (raw) {
      const input = yield* Desk.validated(Ticket.OpenInput, raw);
      yield* desk.checkFiles("staff", input.attachments);
      const id = yield* desk.generate(Ticket.TicketId);
      yield* desk.authorize("open", id);
      return yield* desk.open({
        id,
        requester: new Ticket.PartyRequester({
          partyId: input.requesterId,
          guest: Option.none(),
        }),
        organisationId: Option.fromUndefinedOr(input.organisationId),
        subject: input.subject,
        message: input.message,
        category: Option.fromUndefinedOr(input.category),
        channel: input.channel,
        priority: input.priority ?? "normal",
        viewedArticles: input.viewedArticles ?? [],
        extensions: input.extensions ?? {},
        attachments: input.attachments ?? [],
      });
    }),
    openAsGuest: Effect.fn("Tickets.openAsGuest")(function* (raw) {
      const input = yield* Desk.validated(Ticket.GuestInput, raw);
      yield* desk.checkFiles("guest", input.attachments);
      const id = yield* desk.generate(Ticket.TicketId);
      yield* desk.authorize("open-as-guest", id);
      const { number } = yield* desk.open({
        id,
        requester: new Ticket.GuestRequester({
          guest: new Ticket.GuestContact({
            email: input.email,
            name: Option.fromUndefinedOr(input.name),
          }),
        }),
        organisationId: Option.none(),
        subject: input.subject,
        message: input.message,
        category: Option.fromUndefinedOr(input.category),
        channel: input.channel ?? "web",
        priority: "normal",
        viewedArticles: input.viewedArticles ?? [],
        extensions: input.extensions ?? {},
        attachments: input.attachments ?? [],
      });

      return new Receipt({ ticketId: id, number });
    }),
    get: Effect.fn("Tickets.get")(function* (id) {
      yield* desk.authorize("read", id);
      return yield* tickets.get(id);
    }),
    find: Effect.fn("Tickets.find")(function* (query, request) {
      yield* desk.authorize("list", "*");
      yield* registry.checkConditions(Ticket.ENTITY, query.extensions);
      return yield* tickets.find(query, request);
    }),
    messages: Effect.fn("Tickets.messages")(function* (id, request) {
      yield* desk.authorize("read", id);
      yield* tickets.get(id);
      return yield* desk.listMessages({ eq: { ticketId: id } }, request);
    }),
    attachment: Effect.fn("Tickets.attachment")(function* (id, attachmentId) {
      yield* desk.authorize("read", id);
      return yield* desk.download(id, attachmentId, () => true);
    }),
    update: Effect.fn("Tickets.update")(function* (id, raw, version) {
      const input = yield* Desk.validated(Ticket.UpdateInput, raw);
      yield* desk.authorize("update", id);
      const extensions = yield* registry.validate(Ticket.ENTITY, input.extensions ?? {});
      const command = new Commands.Update({
        input: { ...input, extensions },
        publishable: registry.publishable(Ticket.ENTITY, extensions),
      });
      return yield* desk
        .transact(desk.execute(id, command, version))
        .pipe(Effect.catchTag("BusinessRuleViolation", Effect.die));
    }),
    reply: Effect.fn("Tickets.reply")(function* (id, raw, version) {
      const input = yield* Desk.validated(Ticket.ReplyInput, raw);
      yield* desk.checkFiles("staff", input.attachments);
      yield* desk.authorize("reply", id);
      const account = yield* Effect.service(Auth.Authorizer.CurrentPrincipal);
      return yield* desk.reply(id, input, () => new Ticket.Staff({ account }), version);
    }),
    replyAsRequester: Effect.fn("Tickets.replyAsRequester")(function* (id, raw, version) {
      const input = yield* Desk.validated(Ticket.MessageInput, raw);
      yield* desk.checkFiles("customer", input.attachments);
      yield* desk.authorize("reply-as-requester", id);
      return yield* desk.reply(
        id,
        input,
        ({ requester }) => new Ticket.Customer({ partyId: Ticket.requesterPartyId(requester) }),
        version,
      );
    }),
    addInternalNote: Effect.fn("Tickets.addInternalNote")(function* (id, raw) {
      const input = yield* Desk.validated(Ticket.MessageInput, raw);
      yield* desk.checkFiles("staff", input.attachments);
      yield* desk.authorize("note", id);
      return yield* desk.addNote(id, input);
    }),
    assign: Effect.fn("Tickets.assign")(function* (id, raw, version) {
      const assignee = yield* Desk.validated(Party.Account, raw);
      return yield* change(
        "assign",
        id,
        new Commands.Assign({ assignee: Option.some(assignee) }),
        version,
      );
    }),
    unassign: Effect.fn("Tickets.unassign")(function* (id, version) {
      return yield* change("assign", id, new Commands.Assign({ assignee: Option.none() }), version);
    }),
    setStatus: Effect.fn("Tickets.setStatus")(function* (id, raw, version) {
      const status = yield* Desk.validated(Ticket.Status, raw);
      return yield* change(
        "set-status",
        id,
        new Commands.SetStatus({ status, at: yield* DateTime.now }),
        version,
      );
    }),
    linkArticle: Effect.fn("Tickets.linkArticle")(function* (id, raw, version) {
      const { article, relation, messageId } = yield* Desk.validated(Ticket.ArticleInput, raw);
      yield* desk.authorize("link-article", id);
      if (messageId !== undefined) {
        const message = yield* messages.get(messageId);
        if (message.ticketId !== id) {
          return yield* new BizError.NotFound({ entity: Ticket.MESSAGE_ENTITY, id: messageId });
        }
        if (message.visibility === "internal") {
          return yield* new BizError.BusinessRuleViolation({
            code: "service.article-on-note",
            reason: "The customer sees a ticket's articles, so none belongs to an internal note",
          });
        }
      }
      const added = new Ticket.ArticleLink({
        article,
        relation,
        messageId: Option.fromUndefinedOr(messageId),
      });
      return yield* desk.transact(
        desk.execute(id, new Commands.LinkArticle({ link: added }), version),
      );
    }),
    suggestRequesters: Effect.fn("Tickets.suggestRequesters")(function* (id) {
      yield* desk.authorize("link-requester", id);
      const { requester } = yield* tickets.get(id);
      return yield* Match.valueTags(requester, {
        PartyRequester: () => Effect.succeed([]),
        GuestRequester: ({ guest }) =>
          Effect.map(parties.find({ email: guest.email }), ({ items }) =>
            Array.map(items, (party) => party.id),
          ),
      });
    }),
    linkRequester: Effect.fn("Tickets.linkRequester")(function* (id, partyId, version) {
      yield* desk.authorize("link-requester", id);
      return yield* link(id, partyId, version);
    }),
    linkVerifiedGuest: Effect.fn("Tickets.linkVerifiedGuest")(function* (raw, partyId) {
      const email = yield* Desk.validated(Ticket.Email, raw);
      yield* desk.authorize("link-verified-guest", "*");
      const opened = yield* guestTickets(email);
      return yield* Effect.forEach(opened, ({ id }) => link(id, partyId), { concurrency: 1 });
    }),
  };
};

/**
 * The {@link Tickets} service.
 *
 * It needs the ticket and party repositories, core's attachments (over the
 * host's `BlobStore`), numbering, unit of work and event recorder, the host's extensions (`Extension.layerEmpty` for none)
 * and effect-auth's `Authorizer`.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
 * import * as Company from "@thomasfosterau/effect-biz/Company";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 * import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
 * import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
 * import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
 *
 * // A company, and how it numbers its tickets.
 * const setUp = Effect.gen(function* () {
 *   const { id } = yield* Company.create({
 *     legalName: "Acme Pty Ltd",
 *     tradingName: Option.none(),
 *     registrations: [],
 *     baseCurrency: Currency.make("AUD"),
 *     country: Company.CountryCode.make("AU"),
 *     locale: "en-AU",
 *     timeZone: "Australia/Sydney",
 *     fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
 *     rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
 *   });
 *   yield* NumberSequence.define({
 *     companyId: id,
 *     documentType: Ticket.DOCUMENT_TYPE,
 *     pattern: NumberSequence.Pattern.make("T-{#}"),
 *   });
 *   return id;
 * });
 *
 * const program = Effect.gen(function* () {
 *   const tickets = yield* Tickets.Tickets;
 *   // A contact form's request, from somebody with no account.
 *   const { ticketId, number } = yield* tickets.openAsGuest({
 *     subject: "Cannot sign in",
 *     message: "It says my password is wrong.",
 *     email: "sam@example.com",
 *   });
 *   yield* tickets.addInternalNote(ticketId, { body: "Third one today." });
 *   yield* tickets.reply(ticketId, { body: "Please try resetting it." });
 *   yield* tickets.setStatus(ticketId, "resolved");
 *   yield* tickets.replyAsRequester(ticketId, { body: "It still fails." }); // opens it again
 *   const { status } = yield* tickets.get(ticketId);
 *   return [number, status];
 * });
 *
 * const layer = Tickets.layer.pipe(
 *   Layer.provide([
 *     TicketRepository.layerMemory,
 *     PartyRepository.layerMemory,
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *     Attachments.layer().pipe(
 *       Layer.provide([Attachments.layerRepositoryMemory, BlobStore.layerMemory]), // your own store
 *     ),
 *   ]),
 *   Layer.provideMerge(Layer.mergeAll(NumberSequence.layerMemory, EventRecorder.layer)),
 *   Layer.provideMerge(Layer.mergeAll(Company.layerMemory, UnitOfWork.layerMemory)),
 *   Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layer, Localisation.layerDefault)),
 * );
 *
 * Effect.runPromise(
 *   Effect.flatMap(setUp, (companyId) => Tenancy.withCompany(program, companyId)).pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // ["T-0001", "open"]
 * ```
 */
export const layer: Layer.Layer<Tickets, never, Desk.Requirements> = Layer.effect(
  Tickets,
  Effect.map(Desk.dependencies, serviceOf),
);
