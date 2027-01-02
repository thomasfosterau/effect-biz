/** What `Tickets` and `CustomerTickets` do alike to a ticket, over the stores. */

import { partiesAs, profilesAs } from "../../party/internal/reading.js";
import { serviceLookUp } from "./lookUp.js";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketAttachment from "@thomasfosterau/effect-biz/service/TicketAttachment";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import * as ResponseClock from "@thomasfosterau/effect-biz/service/ResponseClock";
import { Clocks, Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import { TicketStores } from "./stores.js";
import { timing } from "./timing.js";

/** The services both ticket services are built from. */
export const dependencies = Effect.all(
  {
    stores: Effect.service(TicketStores),
    parties: partiesAs(serviceLookUp),
    profiles: profilesAs(serviceLookUp),
    calendars: Effect.service(HolidayCalendar.HolidayCalendars),
    numbers: Effect.service(NumberSequence.NumberSequences),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    registry: Effect.service(Extension.ExtensionRegistry),
    attachments: Effect.service(Attachments.Attachments),
  },
  { concurrency: 1 },
);

type Dependencies = Effect.Success<typeof dependencies>;

/** A ticket to open, its requester known. */
interface Opening {
  readonly requester: Ticket.Requester;
  readonly organisationId: Option.Option<Party.PartyId>;
  readonly subject: string;
  readonly message: string;
  readonly category: Option.Option<string>;
  readonly language: Option.Option<Ticket.Language>;
  readonly channel: Ticket.Channel;
  readonly priority: Ticket.Priority;
  readonly viewedArticles: ReadonlyArray<Ticket.ArticleRef>;
  readonly extensions: Extension.Extensions;
  readonly attachments: ReadonlyArray<TicketAttachment.Upload>;
}

const isMessageId = Schema.is(Ticket.TicketMessageId);

/** What a reader is shown of a stored file; `None` once it is erased. */
const viewOf = ({ id, file }: Attachments.Attachment) =>
  Option.map(
    file,
    ({ name, contentType, size }) =>
      new TicketAttachment.TicketAttachment({ id, name, contentType, size }),
  );

/** A message with those of these files that are on it. */
const withFiles = (
  message: Ticket.TicketMessage,
  files: ReadonlyArray<Attachments.Attachment>,
): Ticket.MessageWithAttachments =>
  new Ticket.MessageWithAttachments({
    ...Struct.pick(message, ["id", "ticketId", "author", "visibility", "body", "audit"]),
    attachments: Array.getSomes(
      Array.map(
        Array.filter(files, ({ entityId }) => entityId === message.id),
        viewOf,
      ),
    ),
  });

/** What both services do to a ticket. */
export const deskOf = ({
  stores,
  parties,
  profiles,
  calendars,
  numbers,
  unitOfWork,
  recorder,
  ids,
  registry,
  attachments,
}: Dependencies) => {
  const { tickets, messages } = stores;
  const { holidaysFor, aimFor } = timing({ stores, profiles, calendars });

  const generate = <K extends string>(schema: Id.IdSchema<K>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

  /** Runs a ticket's own command; the caller opens the transaction. */
  const execute = (id: Ticket.TicketId, command: Commands.Command, version?: number) =>
    tickets
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** Stages a message; a fresh id is never taken. */
  const write = Effect.fn("TicketDesk.write")(function* (
    fields: Pick<Ticket.TicketMessage, "id" | "ticketId" | "author" | "visibility" | "body">,
  ) {
    const message = new Ticket.TicketMessage({ ...fields, audit: yield* Audit.created });
    yield* messages.insert(message).pipe(Effect.catchTag("AlreadyExists", Effect.die));

    return message;
  });

  /**
   * Stores the files of a message that the open transaction writes. Their
   * bytes stay in the blob store if it then fails, so everything that may be
   * refused comes first.
   */
  const attach = (
    messageId: Ticket.TicketMessageId,
    uploads: ReadonlyArray<TicketAttachment.Upload>,
  ) =>
    Effect.forEach(
      uploads,
      (upload, index) =>
        attachments
          .add({ entity: { entityKind: Ticket.MESSAGE_ENTITY, entityId: messageId }, ...upload })
          .pipe(
            Effect.catchTag("ValidationError", (error) =>
              Effect.fail(BizError.at(error, ["attachments", index])),
            ),
          ),
      { concurrency: 1 },
    );

  /** A page of messages with their files. */
  const listMessages = Effect.fn("TicketDesk.listMessages")(function* (
    ...[query, request]: Parameters<typeof messages.find>
  ) {
    const { items, nextCursor } = yield* messages.find(query, request);
    const files = yield* attachments.listMany(
      Ticket.MESSAGE_ENTITY,
      Array.map(items, ({ id }) => id),
    );

    return { items: Array.map(items, (message) => withFiles(message, files)), nextCursor };
  });

  /**
   * A file on one of a ticket's messages that `isSeen` admits. Any other is
   * `NotFound`, whether or not there is one.
   */
  const download = Effect.fn("TicketDesk.download")(function* (
    ticketId: Ticket.TicketId,
    id: Attachments.AttachmentId,
    isSeen: (message: Ticket.TicketMessage) => boolean,
  ) {
    const missing = () => new BizError.NotFound({ entity: Attachments.ENTITY, id });
    const stored = yield* attachments.get(id);
    const { entityKind, entityId } = stored;
    if (entityKind !== Ticket.MESSAGE_ENTITY || !isMessageId(entityId)) return yield* missing();
    const message = yield* messages
      .get(entityId)
      .pipe(Effect.catchTag("NotFound", () => Effect.fail(missing())));
    if (message.ticketId !== ticketId || !isSeen(message)) return yield* missing();
    const attachment = yield* Effect.fromOption(viewOf(stored), missing);

    return new TicketAttachment.Download({ attachment, content: yield* attachments.content(id) });
  });

  /** The requester to store: a merged party's ticket is its survivor's. */
  const settleRequester = (
    requester: Ticket.Requester,
  ): Effect.Effect<
    Ticket.Requester,
    BizError.NotFound | BizError.Unavailable,
    Tenancy.TenantContext
  > =>
    Match.valueTags(requester, {
      GuestRequester: (each) => Effect.succeed(each),
      PartyRequester: ({ partyId, guest }) =>
        Effect.map(
          parties.get(partyId),
          ({ id }) => new Ticket.PartyRequester({ partyId: id, guest }),
        ),
    });

  /** The organisation a ticket is for, which exists and is one. */
  const settleOrganisation = (id: Party.PartyId) =>
    Effect.flatMap(parties.get(id), (party) =>
      Party.isOrganisation(party)
        ? Effect.succeed(party.id)
        : Effect.fail(
            new BizError.BusinessRuleViolation({
              code: "service.not-an-organisation",
              reason: "A ticket is asked for an organisation, not a person",
            }),
          ),
    );

  const open = Effect.fn("TicketDesk.open")(function* (opening: Opening) {
    const extensions = yield* registry.validate(Ticket.ENTITY, opening.extensions);
    const { viewedArticles } = opening;
    const id = yield* generate(Ticket.TicketId);
    const messageId = yield* generate(Ticket.TicketMessageId);
    return yield* transact(
      Effect.gen(function* () {
        const requester = yield* settleRequester(opening.requester);
        const requesterId = Ticket.requesterPartyId(requester);
        const organisationId = yield* Effect.transposeOption(
          Option.map(opening.organisationId, settleOrganisation),
        );
        const companyId = yield* Tenancy.currentCompany;
        // Before the number, whose sequence no other ticket can use until this one is committed.
        yield* attach(messageId, opening.attachments);
        const number = yield* numbers.next(companyId, Ticket.DOCUMENT_TYPE);
        const audit = yield* Audit.created;
        const aim = yield* aimFor(
          { companyId, priority: opening.priority, organisationId, requester },
          audit.createdAt,
        );
        const clocks = Option.flatMap(aim, Clocks.start);
        const ticket = new Ticket.Ticket({
          id,
          companyId,
          number,
          subject: opening.subject,
          category: opening.category,
          language: opening.language,
          channel: opening.channel,
          priority: opening.priority,
          status: "open",
          requester,
          organisationId,
          queueId: Option.none(),
          assignee: Option.none(),
          articles: Commands.addArticles([], viewedArticles, "viewed-before", messageId),
          openedAt: audit.createdAt,
          lastMessageAt: audit.createdAt,
          clocks,
          dueAt: ResponseClock.dueAt(clocks),
          alertAt: ResponseClock.alertAt(clocks),
          rating: Option.none(),
          records: Option.none(),
          milestones: [],
          lastMilestoneAt: audit.createdAt,
          extensions,
          audit,
        });
        yield* tickets.insert(ticket).pipe(Effect.catchTag("AlreadyExists", Effect.die));
        yield* write({
          id: messageId,
          ticketId: id,
          author: new Ticket.Customer({ partyId: requesterId }),
          visibility: "customer",
          body: opening.message,
        });
        yield* recorder.record(
          TicketEvent.Opened.of({
            aggregate: { kind: Ticket.ENTITY, id, version: audit.version },
            payload: {
              ticketId: id,
              messageId,
              number,
              requesterId,
              organisationId,
              channel: ticket.channel,
              priority: ticket.priority,
              viewedArticles,
              extensions: registry.publishable(Ticket.ENTITY, extensions),
            },
          }),
        );

        return ticket;
      }),
    );
  });

  /** Writes a message to the other side and moves the ticket on. `authorOf` reads the stored ticket. */
  const reply = Effect.fn("TicketDesk.reply")(function* (
    ticketId: Ticket.TicketId,
    { body, articles = [], attachments: uploads = [] }: Ticket.ReplyInput,
    authorOf: (ticket: Ticket.Ticket) => Ticket.Author,
    version?: number,
  ) {
    const id = yield* generate(Ticket.TicketMessageId);
    return yield* transact(
      Effect.gen(function* () {
        const ticket = yield* tickets.get(ticketId);
        const author = authorOf(ticket);
        const at = yield* DateTime.now;
        const command = new Commands.Reply({
          messageId: id,
          by: Ticket.sideOf(author),
          at,
          articles,
          holidays: yield* holidaysFor(ticket, at),
        });
        yield* execute(ticketId, command, version).pipe(
          Effect.catchTag("BusinessRuleViolation", Effect.die),
        );
        const message = yield* write({ id, ticketId, author, visibility: "customer", body });

        return withFiles(message, yield* attach(id, uploads));
      }),
    );
  });

  const addNote = Effect.fn("TicketDesk.addNote")(function* (
    ticketId: Ticket.TicketId,
    { body, attachments: uploads = [] }: Ticket.MessageInput,
  ) {
    const author = new Ticket.Staff({
      account: yield* Effect.service(Auth.Authorizer.CurrentPrincipal),
    });
    const id = yield* generate(Ticket.TicketMessageId);
    return yield* transact(
      Effect.gen(function* () {
        const ticket = yield* tickets.get(ticketId);
        if (Audit.isArchived(ticket)) {
          return yield* new BizError.InvalidTransition({
            entity: Ticket.ENTITY,
            id: ticketId,
            from: "archived",
            command: "addInternalNote",
          });
        }
        const note = yield* write({ id, ticketId, author, visibility: "internal", body });
        yield* recorder.record(
          TicketEvent.NoteAdded.of({
            aggregate: { kind: Ticket.MESSAGE_ENTITY, id, version: note.audit.version },
            payload: { ticketId, messageId: id },
          }),
        );

        return withFiles(note, yield* attach(id, uploads));
      }),
    );
  });

  /** Keeps a rating; `by` is the party that gives it, where the host does not vouch for whose it is. */
  const rate = Effect.fn("TicketDesk.rate")(function* (
    id: Ticket.TicketId,
    { score, comment }: Ticket.RatingInput,
    by: Option.Option<Party.PartyId>,
    version?: number,
  ) {
    const rating = new Ticket.Rating({
      score,
      comment: Option.fromUndefinedOr(comment),
      ratedAt: yield* DateTime.now,
    });
    return yield* transact(execute(id, new Commands.Rate({ rating, by }), version));
  });

  /** The person the current principal's account is linked to. */
  const currentParty = Effect.fn("TicketDesk.currentParty")(function* () {
    const account = yield* Effect.service(Auth.Authorizer.CurrentPrincipal);
    const { items } = yield* parties.find({ account });

    return Array.head(items);
  });

  return {
    holidaysFor,
    aimFor,
    execute,
    transact,
    open,
    reply,
    addNote,
    rate,
    listMessages,
    download,
    currentParty,
  };
};
