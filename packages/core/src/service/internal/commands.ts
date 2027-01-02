import * as CalendarDate from "../../CalendarDate.js";
import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Extension from "../../Extension.js";
import * as Party from "../../party/Party.js";
import * as TimelineSource from "../../party/TimelineSource.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as BusinessHours from "../BusinessHours.js";
import * as ResponseClock from "../ResponseClock.js";
import * as ResponseTargets from "../ResponseTargets.js";
import * as Queue from "../Queue.js";
import * as RoutingRules from "../RoutingRules.js";
import * as Ticket from "../Ticket.js";
import * as TicketEvent from "../TicketEvent.js";
import * as Clocks from "./clocks.js";

/** A ticket as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Ticket.ENTITY, Ticket.Ticket, {
  events: [
    TicketEvent.Updated,
    TicketEvent.Replied,
    TicketEvent.Queued,
    TicketEvent.TargetNear,
    TicketEvent.TargetMissed,
    TicketEvent.Retargeted,
    TicketEvent.Assigned,
    TicketEvent.StatusChanged,
    TicketEvent.Resolved,
    TicketEvent.Rated,
    TicketEvent.Closed,
    TicketEvent.Reopened,
    TicketEvent.ArticleLinked,
    TicketEvent.RecordLinked,
    TicketEvent.RecordUnlinked,
    TicketEvent.RequesterLinked,
    TicketEvent.Repointed,
  ],
});

/** A message as an effect-domain type and aggregate. It is only ever created. */
export const messageEntity = Entity.make(Ticket.MESSAGE_ENTITY, Ticket.TicketMessage);

/** What a ticket is given a target by. */
export class Aim extends Schema.Class<Aim, { readonly brand: unique symbol }>(
  "@effect-biz/service/internal/commands/Aim",
)({
  target: Schema.Option(Schema.toType(ResponseTargets.Target)),
  calendar: Schema.toType(BusinessHours.Calendar),
  at: Schema.DateTimeUtc,
}) {}

/** The holidays in the hours that the ticket's clocks count by; none for a ticket without clocks. */
const holidays = Schema.Array(CalendarDate.CalendarDate);

export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateTicket",
  {
    input: Schema.toType(Ticket.UpdateInput),
    /** The extensions of the input its event may carry. */
    publishable: Extension.Extensions,
    /** The target by the priority of the input, when the company has any. */
    aim: Schema.Option(Aim),
    holidays,
  },
) {}

export class Reply extends Schema.TaggedClass<Reply, { readonly brand: unique symbol }>()("Reply", {
  messageId: Ticket.TicketMessageId,
  by: Ticket.Side,
  at: Schema.DateTimeUtc,
  articles: Schema.Array(Schema.toType(Ticket.ArticleRef)),
  holidays,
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
  { status: Ticket.Status, at: Schema.DateTimeUtc, holidays },
) {}

/** Keeps what the requester thought of a resolved ticket. */
export class Rate extends Schema.TaggedClass<Rate, { readonly brand: unique symbol }>()("Rate", {
  rating: Schema.toType(Ticket.Rating),
  /** The party that gives it; `None` when the host vouches that it is the requester's. */
  by: Schema.Option(Party.PartyId),
}) {}

/** Gives the ticket a target anew, or takes the one it has away. */
export class Retarget extends Schema.TaggedClass<Retarget, { readonly brand: unique symbol }>()(
  "Retarget",
  { aim: Aim, holidays },
) {}

/** Says which of the ticket's times are near or up, and moves it on if one was missed. */
export class Announce extends Schema.TaggedClass<Announce, { readonly brand: unique symbol }>()(
  "Announce",
  { at: Schema.DateTimeUtc, escalation: Schema.Option(Enqueue) },
) {}

export class LinkArticle extends Schema.TaggedClass<
  LinkArticle,
  { readonly brand: unique symbol }
>()("LinkArticle", { link: Schema.toType(Ticket.ArticleLink) }) {}

export class LinkRecord extends Schema.TaggedClass<LinkRecord, { readonly brand: unique symbol }>()(
  "LinkRecord",
  { link: Schema.toType(Ticket.RecordLink) },
) {}

export class UnlinkRecord extends Schema.TaggedClass<
  UnlinkRecord,
  { readonly brand: unique symbol }
>()("UnlinkRecord", { record: TimelineSource.RecordRef }) {}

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
  | Rate
  | Retarget
  | Announce
  | LinkArticle
  | LinkRecord
  | UnlinkRecord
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

/** A ticket's clocks, with what its lists and its alerts are found by. */
const withClocks = (clocks: Ticket.Ticket["clocks"]) => ({
  clocks,
  dueAt: ResponseClock.dueAt(clocks),
  alertAt: ResponseClock.alertAt(clocks),
});

/** What a ticket in this status does to its clocks. */
const stepTo = (status: Ticket.Status, isAnswered: boolean): Clocks.Step => {
  const isFinished = status === "resolved" || status === "closed";
  return { isWaiting: status === "open", isAnswered: isAnswered || isFinished, isFinished };
};

/** The clocks once the ticket has gone on to a status. */
const ticked = (
  { clocks }: Pick<Ticket.Ticket, "clocks">,
  { holidays: daysOff, at }: Pick<Reply, "holidays" | "at">,
  step: Clocks.Step,
) => withClocks(Option.map(clocks, (each) => Clocks.step(each, daysOff, at, step)));

/** Whether staff have answered: a ticket waits on its customer only once they have, or have said so. */
const isAnswered = ({
  status,
  clocks,
  openedAt,
  lastMessageAt,
}: Pick<Ticket.Ticket, "status" | "clocks" | "openedAt" | "lastMessageAt">): boolean =>
  Option.match(
    Option.flatMap(clocks, ({ firstResponse }) => firstResponse),
    {
      onSome: ({ doneAt }) => Option.isSome(doneAt),
      // Nothing was counted, so a ticket that has been written on since is taken to be.
      onNone: () => status !== "open" || !Equal.equals(openedAt, lastMessageAt),
    },
  );

/** The clocks by another target. A finished ticket's stay as they are. */
const aimed = (
  ticket: Pick<Ticket.Ticket, "status" | "clocks" | "openedAt" | "lastMessageAt">,
  { aim, holidays: daysOff }: Pick<Retarget, "aim" | "holidays">,
) => {
  const { isWaiting, isFinished } = stepTo(ticket.status, false);
  return withClocks(
    isFinished
      ? ticket.clocks
      : Clocks.retarget(ticket.clocks, daysOff, aim, { isWaiting, isAnswered: isAnswered(ticket) }),
  );
};

/** Whether two sets of clocks give the same times by the same target. */
const isSameTarget = (left: Ticket.Ticket["clocks"], right: Ticket.Ticket["clocks"]): boolean => {
  const aimOf = Option.map((clocks: ResponseClock.Clocks) => [
    clocks.targetId,
    ...Array.map(ResponseClock.entries(clocks), ([kind, { allowed, warnBefore, dueAt }]) => [
      kind,
      allowed,
      warnBefore,
      dueAt,
    ]),
  ]);
  return Equal.equals(aimOf(left), aimOf(right));
};

/** The events of what became near or was missed when the clocks changed. */
const alerts = (
  ticketId: Ticket.TicketId,
  before: Ticket.Ticket["clocks"],
  next: Ticket.Ticket["clocks"],
) =>
  Option.match(next, {
    onNone: () => [],
    onSome: ({ targetId }) =>
      Array.map(Clocks.alertsOf(before, next), ({ kind, alert, dueAt }) =>
        (alert === "missed" ? TicketEvent.TargetMissed : TicketEvent.TargetNear).happened({
          ticketId,
          targetId,
          kind,
          dueAt,
        }),
      ),
  });

/** The events of clocks that are of another target, or of the same one as it has become. */
const retargeted = (
  ticketId: Ticket.TicketId,
  before: Ticket.Ticket["clocks"],
  next: Ticket.Ticket["clocks"],
) =>
  isSameTarget(before, next)
    ? []
    : [
        TicketEvent.Retargeted.happened({
          ticketId,
          targetId: Option.map(next, ({ targetId }) => targetId),
        }),
        ...alerts(ticketId, before, next),
      ];

/** What putting a ticket in a queue changes, and its events. */
const enqueued = (
  ticketId: Ticket.TicketId,
  { queueId: from, assignee: before }: Pick<Ticket.Ticket, "queueId" | "assignee">,
  { queueId, ruleId, assignee }: Enqueue,
) => ({
  next: { queueId: Option.some(queueId), assignee },
  events: [
    TicketEvent.Queued.happened({ ticketId, from, queueId, ruleId }),
    ...(Equal.equals(before, assignee)
      ? []
      : [TicketEvent.Assigned.happened({ ticketId, assignee })]),
  ],
});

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
  .handles(Update, (ticket, { input, publishable, aim, holidays: daysOff }, { id }) => {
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
    if (!Array.isReadonlyArrayNonEmpty(changed)) return Effect.succeed(Decision.unchanged);
    const clocks = Option.match(
      Option.filter(aim, () => changed.includes("priority")),
      {
        onNone: () => withClocks(current.clocks),
        onSome: (given) => aimed(current, { aim: given, holidays: daysOff }),
      },
    );
    return Effect.succeed(
      Decision.accept(Type.patch(ticket, { ...next, ...clocks }), [
        TicketEvent.Updated.happened({ ticketId: id, changed, extensions: publishable }),
        ...retargeted(id, current.clocks, clocks.clocks),
      ]),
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
  .handles(Reply, (ticket, { messageId, by, at, articles, holidays: daysOff }, { id }) => {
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
    const clocks = ticked(ticket.fields, { holidays: daysOff, at }, stepTo(next, by === "staff"));
    return Effect.succeed(
      Decision.accept(
        Type.patch(ticket, {
          ...moved(ticket.fields, next, at),
          ...clocks,
          lastMessageAt: at,
          articles: addArticles(ticket.fields.articles, articles, "sent-by-agent", messageId),
        }),
        [
          TicketEvent.Replied.happened({ ticketId: id, messageId, by, status: next, articles }),
          ...(isReopening(status, next) ? [TicketEvent.Reopened.happened({ ticketId: id })] : []),
          ...alerts(id, ticket.fields.clocks, clocks.clocks),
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
  .handles(Enqueue, (ticket, command, { id }) => {
    if (Option.contains(ticket.fields.queueId, command.queueId)) {
      return Effect.succeed(Decision.unchanged);
    }
    const { next, events } = enqueued(id, ticket.fields, command);
    return Effect.succeed(Decision.accept(Type.patch(ticket, next), events));
  })
  .handles(SetStatus, (ticket, { status: to, at, holidays: daysOff }, { id }) => {
    const { status: from } = ticket.fields;
    const clocks = ticked(ticket.fields, { holidays: daysOff, at }, stepTo(to, false));
    if (from === to) return Effect.succeed(Decision.unchanged);
    return Ticket.isOpenTo(from, to)
      ? Effect.succeed(
          Decision.accept(Type.patch(ticket, { ...moved(ticket.fields, to, at), ...clocks }), [
            statusEvent(id, from, to),
            ...alerts(id, ticket.fields.clocks, clocks.clocks),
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
  .handles(Rate, (ticket, { rating, by }, { id }) =>
    Effect.gen(function* () {
      const { status, requester, rating: before } = ticket.fields;
      const requesterId = Ticket.requesterPartyId(requester);
      if (Option.exists(by, (partyId) => !Option.contains(requesterId, partyId))) {
        return yield* new BizError.BusinessRuleViolation({
          code: "service.not-the-requester",
          reason: "Only whoever asked can rate a ticket",
        });
      }
      if (status !== "resolved") {
        return yield* new BizError.InvalidTransition({
          entity: Ticket.ENTITY,
          id,
          from: status,
          command: "rate",
        });
      }

      const isSame = Option.exists(
        before,
        ({ score, comment }) => score === rating.score && Equal.equals(comment, rating.comment),
      );
      return isSame
        ? Decision.unchanged
        : Decision.accept(Type.patch(ticket, { rating: Option.some(rating) }), [
            TicketEvent.Rated.happened({ ticketId: id, score: rating.score }),
          ]);
    }),
  )
  .handles(Retarget, (ticket, command, { id }) => {
    const { clocks: before } = ticket.fields;
    const next = aimed(ticket.fields, command);
    return Effect.succeed(
      isSameTarget(before, next.clocks)
        ? Decision.unchanged
        : Decision.accept(Type.patch(ticket, next), [...retargeted(id, before, next.clocks)]),
    );
  })
  .handles(Announce, (ticket, { at, escalation }, { id }) => {
    const { clocks: before, queueId } = ticket.fields;
    const next = withClocks(Option.map(before, (clocks) => Clocks.announce(clocks, at)));
    const told = alerts(id, before, next.clocks);
    if (!Array.isReadonlyArrayNonEmpty(told)) return Effect.succeed(Decision.unchanged);
    const queued = Option.map(
      Option.filter(escalation, (to) => !Option.contains(queueId, to.queueId)),
      (to) => enqueued(id, ticket.fields, to),
    );
    return Effect.succeed(
      Decision.accept(Type.patch(ticket, { ...next, ...Option.getOrUndefined(queued)?.next }), [
        ...told,
        ...Option.match(queued, { onNone: () => [], onSome: ({ events }) => events }),
      ]),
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
  .handles(LinkRecord, (ticket, { link }, { id }) => {
    const records = Ticket.recordsOf(ticket.fields);
    return Effect.succeed(
      Array.some(records, ({ record }) => Equal.equals(record, link.record))
        ? Decision.unchanged
        : Decision.accept(
            Type.patch(ticket, { records: Option.some(Array.append(records, link)) }),
            [TicketEvent.RecordLinked.happened({ ticketId: id, link })],
          ),
    );
  })
  .handles(UnlinkRecord, (ticket, { record }, { id }) => {
    const records = Ticket.recordsOf(ticket.fields);
    const [found, others] = Array.partition(records, (each) =>
      Equal.equals(each.record, record) ? Result.succeed(each) : Result.fail(each),
    );
    if (Array.some(found, ({ startedFrom }) => Option.isSome(startedFrom))) {
      return Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "service.record-started",
          reason: "What was started from a ticket stays on it",
        }),
      );
    }

    return Effect.succeed(
      Array.isReadonlyArrayEmpty(found)
        ? Decision.unchanged
        : Decision.accept(
            Type.patch(ticket, {
              records: Option.liftPredicate(others, Array.isArrayNonEmpty),
            }),
            [TicketEvent.RecordUnlinked.happened({ ticketId: id, record })],
          ),
    );
  })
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
