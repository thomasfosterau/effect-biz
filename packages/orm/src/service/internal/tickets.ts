/** What `Tickets` does, over the stores. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import { Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Desk from "./desk.js";
import { queueing } from "./queueing.js";

/** What `Tickets` calls. */
export const tickets = Effect.map(Desk.dependencies, (dependencies): Tickets.Implementation => {
  const {
    stores: { tickets: repository, messages },
    parties,
    registry,
  } = dependencies;
  const desk = Desk.deskOf(dependencies);
  const { queueFor, assigneeIn } = queueing(dependencies.stores);

  /** A command that no business rule refuses, in its own transaction. */
  const unruled = <A, E, R>(run: Effect.Effect<A, E | BizError.BusinessRuleViolation, R>) =>
    desk.transact(run).pipe(Effect.catchTag("BusinessRuleViolation", Effect.die));

  const change = (id: Ticket.TicketId, command: Commands.Command, version?: number) =>
    unruled(desk.execute(id, command, version));

  /** Links a ticket to a party of the tenant. */
  const link = (id: Ticket.TicketId, partyId: Party.PartyId, version?: number) =>
    desk.transact(
      Effect.flatMap(parties.get(partyId), (party) =>
        desk.execute(id, new Commands.LinkRequester({ partyId: party.id }), version),
      ),
    );

  return {
    open: (input) =>
      desk.open({
        requester: new Ticket.PartyRequester({
          partyId: input.requesterId,
          guest: Option.none(),
        }),
        organisationId: Option.fromUndefinedOr(input.organisationId),
        subject: input.subject,
        message: input.message,
        category: Option.fromUndefinedOr(input.category),
        language: Option.fromUndefinedOr(input.language),
        channel: input.channel,
        priority: input.priority ?? "normal",
        viewedArticles: input.viewedArticles ?? [],
        extensions: input.extensions ?? {},
        attachments: input.attachments ?? [],
      }),
    openAsGuest: (input) =>
      Effect.map(
        desk.open({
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
          language: Option.fromUndefinedOr(input.language),
          channel: input.channel ?? "web",
          priority: "normal",
          viewedArticles: input.viewedArticles ?? [],
          extensions: input.extensions ?? {},
          attachments: input.attachments ?? [],
        }),
        ({ id, number }) => new Tickets.Receipt({ ticketId: id, number }),
      ),
    get: (id) => repository.get(id),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Ticket.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    messages: Effect.fnUntraced(function* (id, request) {
      yield* repository.get(id);
      return yield* desk.listMessages({ eq: { ticketId: id } }, request);
    }),
    attachment: (id, attachmentId) => desk.download(id, attachmentId, () => true),
    update: Effect.fnUntraced(function* (id, input, version) {
      const extensions = yield* registry.validate(Ticket.ENTITY, input.extensions ?? {});
      return yield* unruled(
        Effect.gen(function* () {
          const ticket = yield* repository.get(id);
          const { priority = ticket.priority } = input;
          const at = yield* DateTime.now;
          const isMoved = priority !== ticket.priority;
          const command = new Commands.Update({
            input: { ...input, extensions },
            publishable: registry.publishable(Ticket.ENTITY, extensions),
            aim: isMoved
              ? yield* desk.aimFor({ ...fieldsOf(ticket), priority }, at)
              : Option.none(),
            holidays: isMoved ? yield* desk.holidaysFor(ticket, at) : [],
          });
          return yield* desk.execute(id, command, version ?? ticket.audit.version);
        }),
      );
    }),
    reply: Effect.fnUntraced(function* (id, input, version) {
      const account = yield* Effect.service(Auth.Authorizer.CurrentPrincipal);
      return yield* desk.reply(id, input, () => new Ticket.Staff({ account }), version);
    }),
    replyAsRequester: (id, input, version) =>
      desk.reply(
        id,
        input,
        ({ requester }) => new Ticket.Customer({ partyId: Ticket.requesterPartyId(requester) }),
        version,
      ),
    rateAsRequester: (id, input, version) => unruled(desk.rate(id, input, Option.none(), version)),
    addInternalNote: (id, input) => desk.addNote(id, input),
    assign: (id, assignee, version) =>
      change(id, new Commands.Assign({ assignee: Option.some(assignee) }), version),
    unassign: (id, version) =>
      change(id, new Commands.Assign({ assignee: Option.none() }), version),
    moveToQueue: (id, queueId, version) =>
      unruled(
        Effect.gen(function* () {
          const ticket = yield* repository.get(id);
          const queue = yield* queueFor(ticket, queueId);
          const assignee = yield* assigneeIn(queue, ticket, "member");
          return yield* desk.execute(
            id,
            new Commands.Enqueue({ queueId, ruleId: Option.none(), assignee }),
            version ?? ticket.audit.version,
          );
        }),
      ),
    setStatus: (id, status, version) =>
      unruled(
        Effect.gen(function* () {
          const ticket = yield* repository.get(id);
          const at = yield* DateTime.now;
          const holidays = yield* desk.holidaysFor(ticket, at);
          return yield* desk.execute(
            id,
            new Commands.SetStatus({ status, at, holidays }),
            version ?? ticket.audit.version,
          );
        }),
      ),
    linkArticle: Effect.fnUntraced(function* (id, { article, relation, messageId }, version) {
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
    linkRecord: (id, { record, startedFrom }, version) =>
      change(
        id,
        new Commands.LinkRecord({
          link: new Ticket.RecordLink({ record, startedFrom: Option.fromUndefinedOr(startedFrom) }),
        }),
        version,
      ),
    unlinkRecord: (id, { record }, version) =>
      desk.transact(desk.execute(id, new Commands.UnlinkRecord({ record }), version)),
    suggestRequesters: Effect.fnUntraced(function* (id) {
      const { requester } = yield* repository.get(id);
      return yield* Match.valueTags(requester, {
        PartyRequester: () => Effect.succeed([]),
        GuestRequester: ({ guest }) =>
          Effect.map(parties.find({ email: guest.email }), ({ items }) =>
            Array.map(items, (party) => party.id),
          ),
      });
    }),
    linkRequester: link,
    linkVerifiedGuest: Effect.fnUntraced(function* (guestEmail, partyId) {
      const opened = yield* everyPage((page) => repository.find({ guestEmail }, page));
      return yield* Effect.forEach(opened, ({ id }) => link(id, partyId), { concurrency: 1 });
    }),
  };
});
