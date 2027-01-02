/**
 * The ticket model: a customer's request for help, and the conversation on it.
 *
 * A {@link Ticket} is what the request is about, who asked, who answers and
 * how far it has got; its {@link TicketMessage}s are stored beside it. Both
 * are written only through `./Tickets` and `./CustomerTickets`; this module
 * is their schemas and the inputs those commands take.
 *
 * See {@link isOpenTo} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as NumberSequence from "../NumberSequence.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Party from "../party/Party.js";
import * as TimelineSource from "../party/TimelineSource.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Match from "effect/Match";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Queue from "./Queue.js";
import * as ResponseClock from "./ResponseClock.js";
import * as TicketAttachment from "./TicketAttachment.js";

/** The kind of entity a ticket is: what errors, events, extensions and policies name. */
export const ENTITY = "Ticket";

/** The kind of entity a ticket's message is. */
export const MESSAGE_ENTITY = "TicketMessage";

/** The document type tickets are numbered as: the host defines its `NumberSequence` for each company. */
export const DOCUMENT_TYPE = NumberSequence.DocumentType.make("service.ticket");

/** The id of a ticket. */
export const TicketId = Id.make("TicketId");

/** A ticket's id. */
export type TicketId = typeof TicketId.Type;

/** The id of a message on a ticket. */
export const TicketMessageId = Id.make("TicketMessageId");

/** A message's id. */
export type TicketMessageId = typeof TicketMessageId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** What a customer wrote: personal data, whatever is in it. */
const Written = Text.pipe(PersonalData.annotate("contact"));

/** How far a ticket has got. A closed one takes no more messages until it is reopened. */
export const Status = Schema.Literals(["open", "waiting-on-customer", "resolved", "closed"]);

/** How far a ticket has got. */
export type Status = typeof Status.Type;

/** How soon a ticket needs an answer. */
export const Priority = Schema.Literals(["low", "normal", "high", "urgent"]);

/** How soon a ticket needs an answer. */
export type Priority = typeof Priority.Type;

/** How a request arrived, in kebab case: `"web"`, `"email"`, `"phone"`, or a host's own. */
export const Channel = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/));

/** How a request arrived. */
export type Channel = typeof Channel.Type;

/** The BCP 47 tag of the language a request is in: `"fr"`, `"en-AU"`. */
export const Language = Schema.String.check(
  Schema.isPattern(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, { expected: "a BCP 47 language tag" }),
);

/** The language a request is in. */
export type Language = typeof Language.Type;

/** An email address as a guest gave it. Nobody has checked that it is theirs. */
export const Email = Text.check(
  Schema.isPattern(/^[^\s@]+@[^\s@]+$/, { expected: "an email address" }),
).pipe(PersonalData.annotate("contact"));

/** How to reach someone who asked for help without an account. */
export class GuestContact extends Schema.Class<GuestContact, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/GuestContact",
)({
  /** Their email address, unverified. */
  email: Email,
  /** The name they gave. */
  name: Schema.OptionFromNullOr(Text.pipe(PersonalData.annotate("identity"))).pipe(
    PersonalData.annotate("identity"),
  ),
}) {}

/** A requester who is a party. */
export class PartyRequester extends Schema.TaggedClass<
  PartyRequester,
  { readonly brand: unique symbol }
>("@effect-biz/service/Ticket/PartyRequester")("PartyRequester", {
  /** The party. */
  partyId: Party.PartyId,
  /** What they gave as a guest, when the ticket was linked to them later. */
  guest: Schema.OptionFromNullOr(GuestContact),
}) {}

/** A requester known only by what they typed into a form. */
export class GuestRequester extends Schema.TaggedClass<
  GuestRequester,
  { readonly brand: unique symbol }
>("@effect-biz/service/Ticket/GuestRequester")("GuestRequester", {
  /** How to reach them. */
  guest: GuestContact,
}) {}

/** Who asked. */
export const Requester = Schema.Union([PartyRequester, GuestRequester]);

/** Who asked. */
export type Requester = typeof Requester.Type;

/** The records on a ticket, in the order they were put there. */
export const recordsOf = ({ records }: Pick<Ticket, "records">): ReadonlyArray<RecordLink> =>
  Option.getOrElse(records, Array.empty<RecordLink>);

/** The party that asked; `None` for a guest nobody has linked. */
export const requesterPartyId = (requester: Requester): Option.Option<Party.PartyId> =>
  Match.valueTags(requester, {
    PartyRequester: ({ partyId }) => Option.some(partyId),
    GuestRequester: () => Option.none(),
  });

/**
 * An article in a help centre, named as its CMS names it. This module reads
 * nothing from the CMS: the host turns a reference into a link.
 */
export class ArticleRef extends Schema.Class<ArticleRef, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/ArticleRef",
)({
  /** The system that holds it: `"pulpit"`. */
  source: Text,
  /** Its type there: `"help-article"`. */
  type: Text,
  /** Its id there. */
  id: Text,
  /** The language it was read in, when it has several. */
  locale: Schema.OptionFromNullOr(Text),
}) {}

/** How an article came to be on a ticket: the customer had read it, or an agent sent it. */
export const ArticleRelation = Schema.Literals(["viewed-before", "sent-by-agent"]);

/** How an article came to be on a ticket. */
export type ArticleRelation = typeof ArticleRelation.Type;

/** An article on a ticket. The customer sees it. */
export class ArticleLink extends Schema.Class<ArticleLink, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/ArticleLink",
)({
  /** The article. */
  article: ArticleRef,
  /** How it came to be here. */
  relation: ArticleRelation,
  /** The message it came with, when it came with one. */
  messageId: Schema.OptionFromNullOr(TicketMessageId),
}) {}

/** A record that a ticket is about, or that was started from it: an order, a return, a serial number. */
export class RecordLink extends Schema.Class<RecordLink, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/RecordLink",
)({
  /** The record. */
  record: TimelineSource.RecordRef,
  /** For one that was started from the ticket, the record on it that it was made of: a return's order. */
  startedFrom: Schema.OptionFromNullOr(TimelineSource.RecordRef),
}) {}

/** The records on a ticket that has any. */
export const Records = Schema.NonEmptyArray(RecordLink);

/** The records on a ticket that has any. */
export type Records = typeof Records.Type;

/** What a ticket's timeline shows of its status, besides that it was opened. */
export const Milestone = Schema.Literals(["resolved", "closed", "reopened"]);

/** What a ticket's timeline shows of its status, besides that it was opened. */
export type Milestone = typeof Milestone.Type;

/** A time a ticket was resolved, closed or reopened. */
export class MilestoneReached extends Schema.Class<
  MilestoneReached,
  { readonly brand: unique symbol }
>("@effect-biz/service/Ticket/MilestoneReached")({
  /** Which of them. */
  milestone: Milestone,
  /** When. */
  at: Schema.DateTimeUtcFromString,
}) {}

/** How good the help was, from 1 (the worst) to 5. */
export const Score = Schema.Literals([1, 2, 3, 4, 5]);

/** How good the help was, from 1 (the worst) to 5. */
export type Score = typeof Score.Type;

const Comment = Written.check(Schema.isMaxLength(5000));

/** What the requester thought of the help they got. */
export class Rating extends Schema.Class<Rating, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/Rating",
)({
  /** How good it was. */
  score: Score,
  /** What they wrote of it. */
  comment: Schema.OptionFromNullOr(Comment).pipe(PersonalData.annotate("contact")),
  /** When they last gave it. */
  ratedAt: Schema.DateTimeUtcFromString,
}) {}

/** A customer's request for help. */
export class Ticket extends Schema.Class<Ticket, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/Ticket",
)({
  /** The ticket's id. */
  id: TicketId,
  /** The company that was asked. */
  companyId: Tenancy.CompanyId,
  /** The number people quote, from the company's sequence. */
  number: NumberSequence.DocumentNumber,
  /** What it is about, in the requester's words. */
  subject: Written,
  /** The host's own grouping of requests: `"Billing"`. */
  category: Schema.OptionFromNullOr(Text),
  /** How it arrived. */
  channel: Channel,
  /** How soon it needs an answer. */
  priority: Priority,
  /** The language it is in, when that is known. Nothing works it out from what was written. */
  language: Schema.OptionFromNullOr(Language),
  /** How far it has got. */
  status: Status,
  /** Who asked. */
  requester: Requester,
  /** The organisation they asked for, whose managers can follow it. */
  organisationId: Schema.OptionFromNullOr(Party.PartyId),
  /** The queue it is in. */
  queueId: Schema.OptionFromNullOr(Queue.QueueId),
  /** The staff account answering it. */
  assignee: Schema.OptionFromNullOr(Party.Account),
  /** The articles on it. */
  articles: Schema.Array(ArticleLink),
  /** The records it is about, and those started from it; `None` when there are none. */
  records: Schema.OptionFromNullOr(Records),
  /** When it was opened. */
  openedAt: Schema.DateTimeUtcFromString,
  /** When the customer or staff last wrote to the other. An internal note does not count. */
  lastMessageAt: Schema.DateTimeUtcFromString,
  /** Each time it was resolved, closed or reopened, the earliest first. */
  milestones: Schema.Array(MilestoneReached),
  /** When the last of those was, or when it was opened: it has reached none later. */
  lastMilestoneAt: Schema.DateTimeUtcFromString,
  /** How long staff have to answer and to resolve it; `None` without a target. */
  clocks: Schema.OptionFromNullOr(ResponseClock.Clocks),
  /** When the next of the clocks that run is up, or the first of them was; `None` while none runs. */
  dueAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** When there is next something to tell staff of the clocks: for `TicketTargets.announceDue`. */
  alertAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** What the requester thought of it, once it was resolved. */
  rating: Schema.OptionFromNullOr(Rating),
  /** The host's own fields (`Extension`). */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** A message from the customer's side. */
export class Customer extends Schema.TaggedClass<Customer, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/Customer",
)("Customer", {
  /** The party that wrote; `None` for the ticket's guest. */
  partyId: Schema.OptionFromNullOr(Party.PartyId),
}) {}

/** A message from the host's side. */
export class Staff extends Schema.TaggedClass<Staff, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/Staff",
)("Staff", {
  /** The account that wrote. */
  account: Party.Account,
}) {}

/** Who wrote a message. */
export const Author = Schema.Union([Customer, Staff]);

/** Who wrote a message. */
export type Author = typeof Author.Type;

/** A side of the conversation. */
export const Side = Schema.Literals(["customer", "staff"]);

/** A side of the conversation. */
export type Side = typeof Side.Type;

/** The side an author writes for. */
export const sideOf = (author: Author): Side =>
  Match.valueTags(author, {
    Customer: (): Side => "customer",
    Staff: (): Side => "staff",
  });

/** Who a message is for: the customer too, or staff only. */
export const Visibility = Schema.Literals(["customer", "internal"]);

/** Who a message is for. */
export type Visibility = typeof Visibility.Type;

/** A message on a ticket: a side of the conversation, or an internal note. It never changes. */
export class TicketMessage extends Schema.Class<TicketMessage, { readonly brand: unique symbol }>(
  "@effect-biz/service/Ticket/TicketMessage",
)({
  /** The message's id. Ids sort in the order messages were written. */
  id: TicketMessageId,
  /** The ticket it is on. */
  ticketId: TicketId,
  /** Who wrote it. */
  author: Author,
  /** Who it is for. */
  visibility: Visibility,
  /** What it says. */
  body: Written,
  /** When it was written, and the account that recorded it. */
  audit: Audit.AuditFields,
}) {}

/** A message with the files sent with it, without their bytes. An erased file is not among them. */
export class MessageWithAttachments extends TicketMessage.extend<
  MessageWithAttachments,
  { readonly brand: unique symbol }
>("@effect-biz/service/Ticket/MessageWithAttachments")({
  /** The files, in the order they were given. */
  attachments: Schema.Array(TicketAttachment.TicketAttachment),
}) {}

/** The files to send with a message: as many, as large and of such types as `TicketAttachment.Rules` lets its sender. */
const uploads = Schema.optionalKey(Schema.Array(TicketAttachment.Upload));

/** The fields every way of opening a ticket takes. */
const opening = {
  /** What it is about. */
  subject: Written,
  /** The request itself: the ticket's first message. */
  message: Written,
  /** The host's own grouping. */
  category: Schema.optionalKey(Text),
  /** The language the request is in, such as that of the form. */
  language: Schema.optionalKey(Language),
  /** The articles the requester had read. */
  viewedArticles: Schema.optionalKey(Schema.Array(ArticleRef)),
  /** The files sent with the request. */
  attachments: uploads,
};

/** What opening a ticket for a party takes. */
export const OpenInput = Schema.Struct({
  ...opening,
  /** The party that asked. */
  requesterId: Party.PartyId,
  /** The organisation they asked for. */
  organisationId: Schema.optionalKey(Party.PartyId),
  /** How the request arrived. */
  channel: Channel,
  /** How soon it needs an answer; `"normal"` by default. */
  priority: Schema.optionalKey(Priority),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What opening a ticket for a party takes. */
export type OpenInput = typeof OpenInput.Type;

/** What a guest's form gives. */
export const GuestInput = Schema.Struct({
  ...opening,
  /** Where to answer them. */
  email: Email,
  /** Their name. */
  name: Schema.optionalKey(Text.pipe(PersonalData.annotate("identity"))),
  /** How the request arrived; `"web"` by default. */
  channel: Schema.optionalKey(Channel),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a guest's form gives. */
export type GuestInput = typeof GuestInput.Type;

/** What a signed-in customer's form gives. The requester is never among it: it is who they are. */
export const CustomerInput = Schema.Struct({
  ...opening,
  /** An organisation they are a contact of, to ask on its behalf. */
  organisationId: Schema.optionalKey(Party.PartyId),
  /** How the request arrived; `"web"` by default. */
  channel: Schema.optionalKey(Channel),
});

/** What a signed-in customer's form gives. */
export type CustomerInput = typeof CustomerInput.Type;

/** The fields to change on a ticket; one left out stays as it is. */
export const UpdateInput = Schema.Struct({
  /** What it is about. */
  subject: Schema.optionalKey(Written),
  /** The host's own grouping; `None` removes it. */
  category: Schema.optionalKey(Schema.OptionFromNullOr(Text)),
  /** How soon it needs an answer. */
  priority: Schema.optionalKey(Priority),
  /** The language it is in; `None` for one that is not known. */
  language: Schema.optionalKey(Schema.OptionFromNullOr(Language)),
  /** The extensions to set; the other namespaces stay. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** The extension namespaces to remove. */
  removeExtensions: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** The fields to change on a ticket. */
export type UpdateInput = typeof UpdateInput.Type;

/** What a message takes: a customer's reply, or an internal note. */
export const MessageInput = Schema.Struct({
  /** What it says. */
  body: Written,
  /** The files sent with it. */
  attachments: uploads,
});

/** What a message takes. */
export type MessageInput = typeof MessageInput.Type;

/** What a staff reply takes. */
export const ReplyInput = Schema.Struct({
  ...MessageInput.fields,
  /** The articles it sends. */
  articles: Schema.optionalKey(Schema.Array(ArticleRef)),
});

/** What a staff reply takes. */
export type ReplyInput = typeof ReplyInput.Type;

/** What a requester says of a ticket that was resolved. */
export const RatingInput = Schema.Struct({
  /** How good the help was, from 1 (the worst) to 5. */
  score: Score,
  /** Anything they write of it: what is left out is taken off. */
  comment: Schema.optionalKey(Comment),
});

/** What a requester says of a ticket that was resolved. */
export type RatingInput = typeof RatingInput.Type;

/** A record to put on a ticket. */
export const RecordInput = Schema.Struct({
  /** The record, as the module that holds it names it: `{ type: "SalesOrder", id }`. */
  record: TimelineSource.RecordRef,
  /** The record on the ticket that it was made of, when it was started from the ticket. */
  startedFrom: Schema.optionalKey(TimelineSource.RecordRef),
});

/** A record to put on a ticket. */
export type RecordInput = typeof RecordInput.Type;

/** An article to put on a ticket. */
export const ArticleInput = Schema.Struct({
  /** The article. */
  article: ArticleRef,
  /** How it came to be there. */
  relation: ArticleRelation,
  /** The message it came with: one the customer can see. */
  messageId: Schema.optionalKey(TicketMessageId),
});

/** An article to put on a ticket. */
export type ArticleInput = typeof ArticleInput.Type;

/**
 * The statuses staff may set from each: a request is resolved before it is
 * closed, and either can be opened again.
 */
const transitions: Readonly<Record<Status, ReadonlyArray<Status>>> = {
  open: ["waiting-on-customer", "resolved"],
  "waiting-on-customer": ["open", "resolved"],
  resolved: ["open", "closed"],
  closed: ["open"],
};

/**
 * Whether a ticket's status may be set to another.
 *
 * @example
 * ```ts
 * import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
 *
 * console.log(Ticket.isOpenTo("open", "closed")); // false: resolve it first
 * console.log(Ticket.isOpenTo("closed", "open")); // true
 * ```
 */
export const isOpenTo = (from: Status, to: Status): boolean => transitions[from].includes(to);

/**
 * A query over tickets: core's `Query` (`eq: { number }`, `eq: { status }`),
 * whose `search` matches the subject, and conditions on who a ticket
 * concerns. All must hold.
 */
export interface TicketQuery extends Query.Query<Ticket> {
  /** Tickets this party asked for. */
  readonly requester?: Party.PartyId;
  /** Tickets asked for this organisation. */
  readonly organisation?: Party.PartyId;
  /** Tickets any of these parties asked for, or that were asked for one of them. */
  readonly parties?: ReadonlyArray<Party.PartyId>;
  /** Tickets this staff account answers. */
  readonly assignee?: Party.Account;
  /** Tickets with this record on them. */
  readonly record?: TimelineSource.RecordRef;
  /** Tickets in this queue. */
  readonly queue?: Queue.QueueId;
  /** Tickets a guest with this email address opened, in any case, that nobody has linked. */
  readonly guestEmail?: string;
  /** Only the tickets this read scope admits: how a customer's list is kept to their own. */
  readonly visibleTo?: Auth.ReadScope.ReadScope;
}
