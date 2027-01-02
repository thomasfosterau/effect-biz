/**
 * The events a ticket's commands record, each at version 1.
 *
 * A payload carries ids, never what was written, a name or an email address:
 * the subscriber that sends an email loads the ticket.
 *
 * See {@link Opened} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Extension from "../Extension.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import type * as TimelineSource from "../party/TimelineSource.js";
import * as Schema from "effect/Schema";
import * as Queue from "./Queue.js";
import * as ResponseClock from "./ResponseClock.js";
import * as RoutingRules from "./RoutingRules.js";
import * as Ticket from "./Ticket.js";

const ticketId = Ticket.TicketId;

/**
 * A ticket was opened. `requesterId` is null for a guest. Its extensions are
 * those whose schema holds no personal data.
 *
 * @example
 * ```ts
 * import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
 *
 * console.log(TicketEvent.Opened.type, TicketEvent.Opened.version); // "service.ticket.opened" 1
 * ```
 */
export const Opened = DomainEvent.make(
  "service.ticket.opened",
  Schema.Struct({
    ticketId,
    messageId: Ticket.TicketMessageId,
    number: NumberSequence.DocumentNumber,
    requesterId: Schema.OptionFromNullOr(Party.PartyId),
    organisationId: Schema.OptionFromNullOr(Party.PartyId),
    channel: Ticket.Channel,
    priority: Ticket.Priority,
    viewedArticles: Schema.Array(Ticket.ArticleRef),
    extensions: Extension.Extensions,
  }),
);

/** The fields {@link Updated} names. */
const UpdatedField = Schema.Literals(["subject", "category", "priority", "language", "extensions"]);

/**
 * A ticket's own fields changed; `changed` names them. Its extensions are
 * those set whose schema holds no personal data.
 */
export const Updated = DomainEvent.make(
  "service.ticket.updated",
  Schema.Struct({
    ticketId,
    changed: Schema.Array(UpdatedField),
    extensions: Extension.Extensions,
  }),
);

/** The customer or staff wrote to the other. `status` is what the ticket became. */
export const Replied = DomainEvent.make(
  "service.ticket.replied",
  Schema.Struct({
    ticketId,
    messageId: Ticket.TicketMessageId,
    by: Ticket.Side,
    status: Ticket.Status,
    articles: Schema.Array(Ticket.ArticleRef),
  }),
);

/** An internal note was added. Its aggregate is the note: the ticket itself did not change. */
export const NoteAdded = DomainEvent.make(
  "service.ticket.note-added",
  Schema.Struct({ ticketId, messageId: Ticket.TicketMessageId }),
);

/**
 * A ticket came to a queue. `ruleId` is the routing rule that sent it there,
 * and null for the default queue or a move by staff.
 */
export const Queued = DomainEvent.make(
  "service.ticket.queued",
  Schema.Struct({
    ticketId,
    from: Schema.OptionFromNullOr(Queue.QueueId),
    queueId: Queue.QueueId,
    ruleId: Schema.OptionFromNullOr(RoutingRules.RuleId),
  }),
);

/** A ticket was given to a staff account, or (null) to nobody. */
export const Assigned = DomainEvent.make(
  "service.ticket.assigned",
  Schema.Struct({ ticketId, assignee: Schema.OptionFromNullOr(Party.Account) }),
);

/** What is said of a target's time. */
const targetTime = Schema.Struct({
  ticketId,
  targetId: ResponseClock.TargetId,
  kind: ResponseClock.Kind,
  dueAt: Schema.DateTimeUtcFromString,
});

/** The time staff have to answer or resolve a ticket is nearly up. It is said once for each. */
export const TargetNear = DomainEvent.make("service.ticket.target-near", targetTime);

/** The time staff had to answer or resolve a ticket was up at `dueAt`. It is said once for each. */
export const TargetMissed = DomainEvent.make("service.ticket.target-missed", targetTime);

/**
 * A ticket was given a response target after it was opened, or (null) has
 * none any more: its times are others from now on.
 */
export const Retargeted = DomainEvent.make(
  "service.ticket.retargeted",
  Schema.Struct({ ticketId, targetId: Schema.OptionFromNullOr(ResponseClock.TargetId) }),
);

/** Staff moved a ticket between open and waiting on the customer, without a reply. */
export const StatusChanged = DomainEvent.make(
  "service.ticket.status-changed",
  Schema.Struct({ ticketId, from: Ticket.Status, to: Ticket.Status }),
);

/** A ticket was resolved. */
export const Resolved = DomainEvent.make("service.ticket.resolved", Schema.Struct({ ticketId }));

/** The requester rated a resolved ticket, or changed what they gave it. Whether they wrote anything is not said. */
export const Rated = DomainEvent.make(
  "service.ticket.rated",
  Schema.Struct({ ticketId, score: Ticket.Score }),
);

/** A resolved ticket was closed. */
export const Closed = DomainEvent.make("service.ticket.closed", Schema.Struct({ ticketId }));

/** A resolved or closed ticket was opened again, by staff or by the customer's reply. */
export const Reopened = DomainEvent.make("service.ticket.reopened", Schema.Struct({ ticketId }));

/** An article was put on a ticket on its own, not with a message. */
export const ArticleLinked = DomainEvent.make(
  "service.ticket.article-linked",
  Schema.Struct({ ticketId, link: Ticket.ArticleLink }),
);

/** A record was put on a ticket: one that it is about, or that was started from it. */
export const RecordLinked = DomainEvent.make(
  "service.ticket.record-linked",
  Schema.Struct({ ticketId, link: Ticket.RecordLink }),
);

/** A record was taken off a ticket. */
export const RecordUnlinked = DomainEvent.make(
  "service.ticket.record-unlinked",
  Schema.Struct({ ticketId, record: Ticket.RecordLink.fields.record }),
);

/** A guest's ticket was linked to a party. */
export const RequesterLinked = DomainEvent.make(
  "service.ticket.requester-linked",
  Schema.Struct({ ticketId, partyId: Party.PartyId }),
);

/**
 * A ticket's requester or organisation was merged into another party, which
 * the ticket now names: these are its parties from now on.
 */
export const Repointed = DomainEvent.make(
  "service.ticket.repointed",
  Schema.Struct({
    ticketId,
    requesterId: Schema.OptionFromNullOr(Party.PartyId),
    organisationId: Schema.OptionFromNullOr(Party.PartyId),
  }),
);

/** The record of the host's own whose trail says it was put on a ticket; another system's has no trail here. */
const touched = ({ type, id, system }: TimelineSource.RecordRef) =>
  system === undefined ? [{ entityKind: type, entityId: id }] : [];

/**
 * Every event of this module, for `AuditTrail.subscriber`: an internal note
 * also in the trail of its ticket, what opens or answers one in its message's,
 * and a guest's link in the party's.
 */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  AuditTrail.tracked(Opened, {
    touches: ({ messageId }) => [{ entityKind: Ticket.MESSAGE_ENTITY, entityId: messageId }],
  }),
  Updated,
  AuditTrail.tracked(Replied, {
    touches: ({ messageId }) => [{ entityKind: Ticket.MESSAGE_ENTITY, entityId: messageId }],
  }),
  AuditTrail.tracked(NoteAdded, {
    touches: (payload) => [{ entityKind: Ticket.ENTITY, entityId: payload.ticketId }],
  }),
  Queued,
  TargetNear,
  TargetMissed,
  Retargeted,
  Assigned,
  StatusChanged,
  Resolved,
  Rated,
  Closed,
  Reopened,
  ArticleLinked,
  AuditTrail.tracked(RecordLinked, { touches: ({ link }) => touched(link.record) }),
  AuditTrail.tracked(RecordUnlinked, { touches: ({ record }) => touched(record) }),
  AuditTrail.tracked(RequesterLinked, {
    touches: ({ partyId }) => [{ entityKind: Party.ENTITY, entityId: partyId }],
  }),
  Repointed,
]);
