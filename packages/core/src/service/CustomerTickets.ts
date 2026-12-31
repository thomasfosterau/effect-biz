/**
 * The ticket service for customers: what a help centre or a portal calls as
 * the signed-in customer.
 *
 * It acts as the person the `CurrentPrincipal`'s account is linked to (the
 * party module's `linkAccount`), under the `customer-` actions of
 * `TicketAccess.actions`. It returns its own views of a ticket and its
 * messages, which have no field for an internal note, an assignee, a priority
 * or the host's extensions. A ticket the customer may not see is `NotFound`,
 * as one that does not exist is.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Attachments from "../Attachments.js";
import * as BizError from "../BizError.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import * as Party from "../party/Party.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Desk from "./internal/desk.js";
import * as Scope from "./internal/scope.js";
import * as Ticket from "./Ticket.js";
import * as TicketAccess from "./TicketAccess.js";
import * as TicketAttachment from "./TicketAttachment.js";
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
  ) => Effect.Effect<CustomerTicket, BizError.NotFound | BizError.Unavailable, Desk.CallContext>;
  /** One page of the tickets they may see: no hidden one is counted or leaves a gap. */
  readonly find: (
    query: CustomerQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CustomerTicket>,
    BizError.ValidationError | BizError.Unavailable,
    Desk.CallContext
  >;
  /** One page of a ticket's conversation, oldest first. */
  readonly messages: (
    id: Ticket.TicketId,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<CustomerMessage>,
    BizError.NotFound | BizError.ValidationError | BizError.Unavailable,
    Desk.CallContext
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
    Desk.CallContext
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
    Desk.CallContext
  >;
}

/**
 * The ticket service, for customers.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class CustomerTickets extends Context.Service<CustomerTickets, Service>()(
  "@effect-biz/service/CustomerTickets/CustomerTickets",
) {}

const viewOf = (ticket: Ticket.Ticket): CustomerTicket =>
  new CustomerTicket({
    id: ticket.id,
    number: ticket.number,
    subject: ticket.subject,
    category: ticket.category,
    status: ticket.status,
    requesterId: Ticket.requesterPartyId(ticket.requester),
    organisationId: ticket.organisationId,
    articles: ticket.articles,
    openedAt: ticket.openedAt,
    lastMessageAt: ticket.lastMessageAt,
  });

const messageViewOf = ({
  id,
  author,
  body,
  attachments,
  audit,
}: Ticket.MessageWithAttachments): CustomerMessage =>
  new CustomerMessage({
    id,
    by: Ticket.sideOf(author),
    body,
    attachments,
    sentAt: audit.createdAt,
  });

/** What {@link layer} takes. */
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

const serviceOf = (
  dependencies: Effect.Success<typeof Desk.dependencies>,
  resolver: Auth.Authorizer.EntityResolver["Service"],
  policies: ReadonlyArray<Auth.Policy.DeclarativePolicy>,
): Service => {
  const { tickets } = dependencies;
  const desk = Desk.deskOf(dependencies);
  const readAction = Auth.Entity.ref("Action", TicketAccess.actions.action("customer-read"));

  /** Refuses a ticket the customer may not see as one that is not there. */
  const see = (id: Ticket.TicketId) =>
    desk
      .authorize("customer-read", id)
      .pipe(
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

  /** The person the customer's account is linked to. */
  const customer = Effect.flatMap(
    desk.currentParty(),
    Effect.fromOption(
      () =>
        new BizError.BusinessRuleViolation({
          code: "service.no-linked-party",
          reason: "The account is linked to no person",
        }),
    ),
  );

  return {
    open: Effect.fn("CustomerTickets.open")(function* (raw) {
      const input = yield* Desk.validated(Ticket.CustomerInput, raw);
      yield* desk.checkFiles("customer", input.attachments);
      const id = yield* desk.generate(Ticket.TicketId);
      yield* desk.authorize("customer-open", id);
      const party = yield* customer;
      const { organisationId } = input;
      if (
        organisationId !== undefined &&
        !Array.some(
          party.relationships,
          ({ kind, partyId }) => kind === "contact-of" && partyId === organisationId,
        )
      ) {
        return yield* new BizError.BusinessRuleViolation({
          code: "service.not-a-contact",
          reason: "The customer is not a contact of that organisation",
        });
      }
      const ticket = yield* desk.open({
        id,
        requester: new Ticket.PartyRequester({ partyId: party.id, guest: Option.none() }),
        organisationId: Option.fromUndefinedOr(organisationId),
        subject: input.subject,
        message: input.message,
        category: Option.fromUndefinedOr(input.category),
        channel: input.channel ?? "web",
        priority: "normal",
        viewedArticles: input.viewedArticles ?? [],
        extensions: {},
        attachments: input.attachments ?? [],
      });

      return viewOf(ticket);
    }),
    get: Effect.fn("CustomerTickets.get")(function* (id) {
      yield* see(id);

      return viewOf(yield* tickets.get(id));
    }),
    find: Effect.fn("CustomerTickets.find")(function* (query, request) {
      const visibleTo = yield* visible();
      const { status, organisationId, search, latest = "answered" } = query;
      const { items, nextCursor } = yield* tickets.find(
        {
          visibleTo,
          sort: [
            { field: latest === "answered" ? "lastMessageAt" : "openedAt", direction: "desc" },
          ],
          ...(status && { in: { status } }),
          ...(organisationId && { organisation: organisationId }),
          ...(search !== undefined && { search }),
        },
        request,
      );

      return { items: Array.map(items, viewOf), nextCursor };
    }),
    messages: Effect.fn("CustomerTickets.messages")(function* (id, request) {
      yield* see(id);
      const { items, nextCursor } = yield* desk.listMessages(
        { eq: { ticketId: id, visibility: "customer" } },
        request,
      );

      return { items: Array.map(items, messageViewOf), nextCursor };
    }),
    attachment: Effect.fn("CustomerTickets.attachment")(function* (id, attachmentId) {
      yield* see(id);
      return yield* desk.download(id, attachmentId, ({ visibility }) => visibility === "customer");
    }),
    reply: Effect.fn("CustomerTickets.reply")(function* (id, raw) {
      const input = yield* Desk.validated(Ticket.MessageInput, raw);
      yield* desk.checkFiles("customer", input.attachments);
      yield* see(id);
      yield* desk.authorize("customer-reply", id);
      const { id: partyId } = yield* customer;
      const message = yield* desk.reply(
        id,
        input,
        () => new Ticket.Customer({ partyId: Option.some(partyId) }),
      );

      return messageViewOf(message);
    }),
  };
};

/**
 * The {@link CustomerTickets} service.
 *
 * It needs what `Tickets.layer` does, and the `EntityResolver` the
 * `Authorizer` was given, whose `User` (or whatever the host calls an
 * account) is the party module's `PartyAccess.resolver` and whose `Ticket`
 * is `TicketAccess.resolver`.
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
 * import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 * import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
 * import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
 * import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
 * import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
 * import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
 * import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
 * import * as TicketRepository from "@thomasfosterau/effect-biz/service/TicketRepository";
 * import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
 *
 * const ana = Auth.Entity.ref("User", "ana");
 * const sam = Auth.Entity.ref("User", "sam");
 *
 * // Staff: Ana may do anything with a party or a ticket. Customers: the ready-made rules.
 * const policies = [
 *   Auth.Policy.permit({ id: "staff", principal: Auth.Policy.eq(ana) }),
 *   ...TicketAccess.policies,
 * ];
 * const model = Authorization.model({
 *   principals: ["User"],
 *   catalogues: [Parties.actions, TicketAccess.actions],
 *   entities: { User: PartyAccess.declaration },
 * });
 *
 * // What the policies read: the party behind an account, and a ticket's requester and organisation.
 * const resolvers = Layer.unwrap(
 *   Effect.map(
 *     Effect.all({ User: PartyAccess.resolver(), Ticket: TicketAccess.resolver }),
 *     Authorization.layerResolvers,
 *   ),
 * );
 *
 * const layer = Layer.mergeAll(Tickets.layer, CustomerTickets.layer(), Parties.layer).pipe(
 *   Layer.provide(Auth.Authorizer.Authorizer.layer({ policies, model })),
 *   Layer.provide(resolvers),
 *   Layer.provide([
 *     TicketRepository.layerMemory,
 *     PartyRepository.layerMemory,
 *     ProfileRepository.layerMemory,
 *     Extension.layerEmpty,
 *     Attachments.layer().pipe(
 *       Layer.provide([Attachments.layerRepositoryMemory, BlobStore.layerMemory]), // your own store
 *     ),
 *   ]),
 *   Layer.provideMerge(Layer.mergeAll(NumberSequence.layerMemory, EventRecorder.layer)),
 *   Layer.provideMerge(Layer.mergeAll(Company.layerMemory, UnitOfWork.layerMemory)),
 *   Layer.provideMerge(Layer.mergeAll(Outbox.layerMemory, Id.layer, Localisation.layerDefault)),
 * );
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
 * // Runs an effect as a signed-in account.
 * const as =
 *   (account: Auth.Entity.EntityRef) =>
 *   <A, E, R>(self: Effect.Effect<A, E, R>) =>
 *     self.pipe(Authorization.withActor(), Auth.Authorizer.CurrentPrincipal.provide(account));
 *
 * const program = Effect.gen(function* () {
 *   const parties = yield* Parties.Parties;
 *   const tickets = yield* Tickets.Tickets;
 *   const customers = yield* CustomerTickets.CustomerTickets;
 *
 *   // Once, when Sam's account is made: whose it is.
 *   const { id: partyId } = yield* parties.create({
 *     details: new Party.Person({
 *       givenName: "Sam",
 *       familyName: Option.none(),
 *       preferredName: Option.none(),
 *     }),
 *   });
 *   yield* parties.linkAccount(partyId, sam);
 *
 *   const ticket = yield* customers
 *     .open({ subject: "Cannot sign in", message: "It says my password is wrong." })
 *     .pipe(as(sam));
 *   yield* tickets.addInternalNote(ticket.id, { body: "Third one today." });
 *   yield* tickets.reply(ticket.id, { body: "Please try resetting it." });
 *
 *   const seen = yield* customers.messages(ticket.id).pipe(as(sam));
 *   yield* parties.unlinkAccount(partyId, sam);
 *   const after = yield* Effect.flip(customers.get(ticket.id)).pipe(as(sam));
 *   return [seen.items.map(({ by }) => by), after._tag];
 * }).pipe(as(ana));
 *
 * Effect.runPromise(
 *   Effect.flatMap(as(ana)(setUp), (companyId) => Tenancy.withCompany(program, companyId)).pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // [["customer", "staff"], "NotFound"]
 * ```
 */
export const layer = ({ policies = TicketAccess.policies }: Options = {}): Layer.Layer<
  CustomerTickets,
  never,
  Desk.Requirements | Auth.Authorizer.EntityResolver
> =>
  Layer.effect(
    CustomerTickets,
    Effect.zipWith(
      Desk.dependencies,
      Effect.service(Auth.Authorizer.EntityResolver),
      (dependencies, resolver) => serviceOf(dependencies, resolver, policies),
    ),
  );
