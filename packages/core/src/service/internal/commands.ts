import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Extension from "../../Extension.js";
import * as Party from "../../party/Party.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Queue from "../Queue.js";
import * as RoutingRules from "../RoutingRules.js";
import * as Ticket from "../Ticket.js";
import * as TicketEvent from "../TicketEvent.js";

/** A ticket as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Ticket.ENTITY, Ticket.Ticket, {
  events: [
    TicketEvent.Updated,
    TicketEvent.Replied,
    TicketEvent.Queued,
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

/** Puts the ticket in a queue, with whoever has it from then on. */
export class Enqueue extends Schema.TaggedClass<Enqueue, { readonly brand: unique symbol }>()(
  "Enqueue",
  {
    queueId: Queue.QueueId,
    /** The rule that sent it there, unless staff or the default did. */
    ruleId: Schema.Option(RoutingRules.RuleId),
    assignee: Schema.Option(Party.Account),
  },
) {}

export class SetStatus extends Schema.TaggedClass<SetStatus, { readonly brand: unique symbol }>()(
  "SetStatus",
  { status: Ticket.Status, at: Schema.DateTimeUtc },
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
export type Command =
  | Update
  | Repoint
  | Reply
  | Assign
  | Enqueue
  | SetStatus
  | LinkArticle
  | LinkRequester;

/** The articles with these added, each link once. */
export const addArticles = (
  links: ReadonlyArray<Ticket.ArticleLink>,
  articles: ReadonlyArray<Ticket.ArticleRef>,
  relation: Ticket.ArticleRelation,
  messageId: Ticket.TicketMessageId,
): ReadonlyArray<Ticket.ArticleLink> =>
  Array.dedupe([
    ...links,
    ...Array.map(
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

/** What going from one status to another is on a ticket's timeline, if anything. */
const milestoneOf = (from: Ticket.Status, to: Ticket.Status): Option.Option<Ticket.Milestone> =>
  isReopening(from, to)
    ? Option.some("reopened")
    : Option.filter(Option.some(to), (status) => status === "resolved" || status === "closed");

/**
 * The fields a change of status sets. Clocks differ, so a milestone is never
 * earlier than the last: the timeline finds tickets by `lastMilestoneAt`.
 */
const moved = (
  {
    status: from,
    milestones,
    lastMilestoneAt,
  }: Pick<Ticket.Ticket, "status" | "milestones" | "lastMilestoneAt">,
  to: Ticket.Status,
  now: DateTime.Utc,
) => {
  const at = DateTime.max(lastMilestoneAt, now);
  return {
    status: to,
    ...Option.match(from === to ? Option.none() : milestoneOf(from, to), {
      onNone: () => ({}),
      onSome: (milestone) => ({
        milestones: Array.append(milestones, new Ticket.MilestoneReached({ milestone, at })),
        lastMilestoneAt: at,
      }),
    }),
  };
};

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

/** A ticket's aggregate, deciding every command of this module. */
export const aggregate = entity.aggregate
  .handles(Update, (ticket, { input, publishable }, { id }) => {
    const current = ticket.fields;
    const next = {
      subject: input.subject ?? current.subject,
      category: input.category ?? current.category,
      priority: input.priority ?? current.priority,
      language: input.language ?? current.language,
      extensions: {
        ...Struct.omit(current.extensions, input.removeExtensions ?? []),
        ...input.extensions,
      },
    };
    const changed = Array.filter(
      Struct.keys(next),
      (field) => !Equal.equals(next[field], current[field]),
    );
    return Effect.succeed(
      Array.isReadonlyArrayNonEmpty(changed)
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
      Equal.equals(next, { requester, organisationId })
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
          ...moved(ticket.fields, next, at),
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
      Equal.equals(ticket.fields.assignee, assignee)
        ? Decision.unchanged
        : Decision.accept(Type.patch(ticket, { assignee }), [
            TicketEvent.Assigned.happened({ ticketId: id, assignee }),
          ]),
    ),
  )
  .handles(Enqueue, (ticket, { queueId, ruleId, assignee }, { id }) => {
    const { queueId: from, assignee: before } = ticket.fields;
    if (Option.contains(from, queueId)) return Effect.succeed(Decision.unchanged);
    const queued = TicketEvent.Queued.happened({ ticketId: id, from, queueId, ruleId });
    return Effect.succeed(
      Decision.accept(Type.patch(ticket, { queueId: Option.some(queueId), assignee }), [
        queued,
        ...(Equal.equals(before, assignee)
          ? []
          : [TicketEvent.Assigned.happened({ ticketId: id, assignee })]),
      ]),
    );
  })
  .handles(SetStatus, (ticket, { status: to, at }, { id }) => {
    const { status: from } = ticket.fields;
    if (from === to) return Effect.succeed(Decision.unchanged);
    return Ticket.isOpenTo(from, to)
      ? Effect.succeed(
          Decision.accept(Type.patch(ticket, moved(ticket.fields, to, at)), [
            statusEvent(id, from, to),
          ]),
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
      Array.some(ticket.fields.articles, Equal.equals(link))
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
