import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Ticket from "../Ticket.js";
import * as TicketEvent from "../TicketEvent.js";

/** A ticket as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Ticket.ENTITY, Ticket.Ticket, {
  events: [
    TicketEvent.Updated,
    TicketEvent.Replied,
    TicketEvent.Assigned,
    TicketEvent.StatusChanged,
    TicketEvent.Resolved,
    TicketEvent.Closed,
    TicketEvent.Reopened,
    TicketEvent.ArticleLinked,
    TicketEvent.RequesterLinked,
    TicketEvent.Repointed,
  ],
});

/** A message as an effect-domain type and aggregate. It is only ever created. */
export const messageEntity = Entity.make(Ticket.MESSAGE_ENTITY, Ticket.TicketMessage);

export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateTicket",
  {
    input: Schema.toType(Ticket.UpdateInput),
    /** The extensions of the input its event may carry. */
    publishable: Extension.Extensions,
  },
) {}

export class Reply extends Schema.TaggedClass<Reply, { readonly brand: unique symbol }>()("Reply", {
  messageId: Ticket.TicketMessageId,
  by: Ticket.Side,
  at: Schema.DateTimeUtc,
  articles: Schema.Array(Schema.toType(Ticket.ArticleRef)),
}) {}

export class Assign extends Schema.TaggedClass<Assign, { readonly brand: unique symbol }>()(
  "Assign",
  { assignee: Schema.Option(Party.Account) },
) {}

export class SetStatus extends Schema.TaggedClass<SetStatus, { readonly brand: unique symbol }>()(
  "SetStatus",
  { status: Ticket.Status },
) {}

export class LinkArticle extends Schema.TaggedClass<
  LinkArticle,
  { readonly brand: unique symbol }
>()("LinkArticle", { link: Schema.toType(Ticket.ArticleLink) }) {}

export class LinkRequester extends Schema.TaggedClass<
  LinkRequester,
  { readonly brand: unique symbol }
>()("LinkRequester", { partyId: Party.PartyId }) {}

/** Names the survivor wherever the ticket names one of the parties merged into it. */
export class Repoint extends Schema.TaggedClass<Repoint, { readonly brand: unique symbol }>()(
  "RepointTicket",
  { mergedIds: Schema.Array(Party.PartyId), survivorId: Party.PartyId },
) {}

/** Any of a ticket's own commands. */
export type Command = Update | Repoint | Reply | Assign | SetStatus | LinkArticle | LinkRequester;

/** The articles with these added, each link once. */
export const addArticles = (
  links: ReadonlyArray<Ticket.ArticleLink>,
  articles: ReadonlyArray<Ticket.ArticleRef>,
  relation: Ticket.ArticleRelation,
  messageId: Ticket.TicketMessageId,
): ReadonlyArray<Ticket.ArticleLink> =>
  Arr.dedupe([
    ...links,
    ...Arr.map(
      articles,
      (article) => new Ticket.ArticleLink({ article, relation, messageId: Option.some(messageId) }),
    ),
  ]);

/** What a reply makes of the status: a customer's always needs staff, and staff's leaves a resolved ticket so. */
const statusAfter = (status: Ticket.Status, by: Ticket.Side): Ticket.Status =>
  by === "customer" ? "open" : status === "resolved" ? "resolved" : "waiting-on-customer";

/** Whether going from one status to another opens a finished ticket again. */
const isReopening = (from: Ticket.Status, to: Ticket.Status): boolean =>
  to === "open" && (from === "resolved" || from === "closed");

/** The verb of each status, as a refusal names it. */
const verbOf: Readonly<Record<Ticket.Status, string>> = {
  open: "reopen",
  "waiting-on-customer": "wait",
  resolved: "resolve",
  closed: "close",
};

/** The event of a status staff set. */
const statusEvent = (ticketId: Ticket.TicketId, from: Ticket.Status, to: Ticket.Status) =>
  isReopening(from, to)
    ? TicketEvent.Reopened.happened({ ticketId })
    : Match.value(to).pipe(
        Match.when("resolved", () => TicketEvent.Resolved.happened({ ticketId })),
        Match.when("closed", () => TicketEvent.Closed.happened({ ticketId })),
        Match.orElse(() => TicketEvent.StatusChanged.happened({ ticketId, from, to })),
      );

/** A ticket's aggregate, deciding every command of this package. */
export const aggregate = entity.aggregate
  .handles(Update, (ticket, { input, publishable }, { id }) => {
    const current = ticket.fields;
    const next = {
      subject: input.subject ?? current.subject,
      category: input.category ?? current.category,
      priority: input.priority ?? current.priority,
      extensions: {
        ...Struct.omit(current.extensions, input.removeExtensions ?? []),
        ...input.extensions,
      },
    };
    const changed = Arr.filter(
      Struct.keys(next),
      (field) => !Eq.equals(next[field], current[field]),
    );
    return Effect.succeed(
      Arr.isReadonlyArrayNonEmpty(changed)
        ? Decision.accept(Type.patch(ticket, next), [
            TicketEvent.Updated.happened({ ticketId: id, changed, extensions: publishable }),
          ])
        : Decision.unchanged,
    );
  })
  .handles(Repoint, (ticket, { mergedIds, survivorId }, { id }) => {
    const { requester, organisationId } = ticket.fields;
    const settle = (partyId: Party.PartyId) => (mergedIds.includes(partyId) ? survivorId : partyId);
    const next = {
      requester: Match.valueTags(requester, {
        GuestRequester: (each): Ticket.Requester => each,
        PartyRequester: ({ partyId, guest }): Ticket.Requester =>
          new Ticket.PartyRequester({ partyId: settle(partyId), guest }),
      }),
      organisationId: Option.map(organisationId, settle),
    };
    return Effect.succeed(
      Eq.equals(next, { requester, organisationId })
        ? Decision.unchanged
        : Decision.accept(Type.patch(ticket, next), [
            TicketEvent.Repointed.happened({
              ticketId: id,
              requesterId: Ticket.requesterPartyId(next.requester),
              organisationId: next.organisationId,
            }),
          ]),
    );
  })
  .handles(Reply, (ticket, { messageId, by, at, articles }, { id }) => {
    const { status } = ticket.fields;
    if (status === "closed") {
      return Effect.fail(
        new BizError.InvalidTransition({
          entity: Ticket.ENTITY,
          id,
          from: status,
          command: "reply",
        }),
      );
    }
    const next = statusAfter(status, by);
    return Effect.succeed(
      Decision.accept(
        Type.patch(ticket, {
          status: next,
          lastMessageAt: at,
          articles: addArticles(ticket.fields.articles, articles, "sent-by-agent", messageId),
        }),
        [
          TicketEvent.Replied.happened({ ticketId: id, messageId, by, status: next, articles }),
          ...(isReopening(status, next) ? [TicketEvent.Reopened.happened({ ticketId: id })] : []),
        ],
      ),
    );
  })
  .handles(Assign, (ticket, { assignee }, { id }) =>
    Effect.succeed(
      Eq.equals(ticket.fields.assignee, assignee)
        ? Decision.unchanged
        : Decision.accept(Type.patch(ticket, { assignee }), [
            TicketEvent.Assigned.happened({ ticketId: id, assignee }),
          ]),
    ),
  )
  .handles(SetStatus, (ticket, { status: to }, { id }) => {
    const { status: from } = ticket.fields;
    if (from === to) return Effect.succeed(Decision.unchanged);
    return Ticket.isOpenTo(from, to)
      ? Effect.succeed(
          Decision.accept(Type.patch(ticket, { status: to }), [statusEvent(id, from, to)]),
        )
      : Effect.fail(
          new BizError.InvalidTransition({
            entity: Ticket.ENTITY,
            id,
            from,
            command: verbOf[to],
          }),
        );
  })
  .handles(LinkArticle, (ticket, { link }, { id }) =>
    Effect.succeed(
      Arr.some(ticket.fields.articles, Eq.equals(link))
        ? Decision.unchanged
        : Decision.accept(Type.patch(ticket, { articles: [...ticket.fields.articles, link] }), [
            TicketEvent.ArticleLinked.happened({ ticketId: id, link }),
          ]),
    ),
  )
  .handles(LinkRequester, (ticket, { partyId }, { id }) => {
    const { requester } = ticket.fields;
    if (Option.contains(Ticket.requesterPartyId(requester), partyId)) {
      return Effect.succeed(Decision.unchanged);
    }
    const guest = Match.valueTags(requester, {
      GuestRequester: (each) => Option.some(each.guest),
      PartyRequester: (each) => each.guest,
    });
    return Option.match(guest, {
      onNone: () =>
        Effect.fail(
          new BizError.BusinessRuleViolation({
            code: "service.requester-fixed",
            reason: "Only a ticket a guest opened can be linked to a party",
          }),
        ),
      onSome: () =>
        Effect.succeed(
          Decision.accept(
            Type.patch(ticket, { requester: new Ticket.PartyRequester({ partyId, guest }) }),
            [TicketEvent.RequesterLinked.happened({ ticketId: id, partyId })],
          ),
        ),
    });
  });
