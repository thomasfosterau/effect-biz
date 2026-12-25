/**
 * The activity model: something staff did with a party, or are to do.
 *
 * A call, a meeting, a note or an email somebody logged is recorded once it
 * has happened; a task or a call to make is planned first. An
 * {@link Activity} is written only through `./Activities`.
 *
 * See {@link settledAt} for an example.
 *
 * @module
 */

import type * as Query from "../Query.js";
import * as Audit from "../Audit.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as PersonalData from "../PersonalData.js";
import * as Party from "../party/Party.js";
import * as TimelineSource from "../party/TimelineSource.js";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The kind of entity an activity is: what errors, events and extensions name. */
export const ENTITY = "Activity";

/** An activity's id. */
export const ActivityId = Id.make("ActivityId");

/** An activity's id. */
export type ActivityId = typeof ActivityId.Type;

/** What was or is to be done, in kebab case: `task`, `call`, `meeting`, `email`, `note`, or the host's own. */
export const ActivityType = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/));

/** What was or is to be done. */
export type ActivityType = typeof ActivityType.Type;

/** How far an activity has got. */
export const Status = Schema.Literals(["planned", "done", "cancelled"]);

/** How far an activity has got. */
export type Status = typeof Status.Type;

/** The most parties, attendees or records an activity names. */
export const maxNamed = 100;

/** What staff wrote, which may say anything about anybody. */
const Written = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(PersonalData.annotate("contact"));

const PartyIds = Schema.Array(Party.PartyId).check(Schema.isMaxLength(maxNamed));
const Accounts = Schema.Array(Party.Account).check(Schema.isMaxLength(maxNamed));
const Records = Schema.Array(TimelineSource.RecordRef).check(Schema.isMaxLength(maxNamed));

/** Something staff did with a party, or are to do. */
export class Activity extends Schema.Class<Activity, { readonly brand: unique symbol }>(
  "@effect-biz/crm/Activity/Activity",
)({
  /** Its id. */
  id: ActivityId,
  /** What was or is to be done. */
  type: ActivityType,
  /** A line that says what it is about. */
  subject: Written,
  /** What was said, or is to be done. */
  body: Schema.OptionFromNullOr(Written),
  /** How far it has got. */
  status: Status,
  /** When it is to be done by. */
  dueAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** When to remind its assignee; `None` once they have been. */
  remindAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** When it happened, once it is done. */
  occurredAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  /** What activities are sorted by ({@link settledAt}). */
  at: Schema.DateTimeUtcFromString,
  /** The staff account that is to do it. */
  assignee: Schema.OptionFromNullOr(Party.Account),
  /** The parties it is with. */
  partyIds: Schema.Array(Party.PartyId),
  /** The staff accounts that took part. */
  attendees: Schema.Array(Party.Account),
  /** The records it is about: a lead, an order, a ticket in another system. */
  relatedTo: Schema.Array(TimelineSource.RecordRef),
  /** The host's own fields (`./Extension`). */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/**
 * The time an activity is sorted by: when it happened, or else when it is
 * due, or else when it was entered.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
 *
 * const at = Activity.settledAt({
 *   occurredAt: Option.none(),
 *   dueAt: Option.some(DateTime.makeUnsafe("2026-03-02T01:00:00Z")),
 *   createdAt: DateTime.makeUnsafe("2026-03-01T01:00:00Z"),
 * });
 * console.log(DateTime.formatIso(at)); // "2026-03-02T01:00:00.000Z"
 * ```
 */
export const settledAt = ({
  occurredAt,
  dueAt,
  createdAt,
}: Pick<Activity, "occurredAt" | "dueAt"> & {
  /** When it was entered. */
  readonly createdAt: DateTime.Utc;
}): DateTime.Utc =>
  Option.getOrElse(
    Option.orElse(occurredAt, () => dueAt),
    () => createdAt,
  );

/** What logging and planning both take. */
const common = {
  /** What was or is to be done. */
  type: ActivityType,
  /** A line that says what it is about. */
  subject: Written,
  /** What was said, or is to be done. */
  body: Schema.optionalKey(Written),
  /** The parties it is with. */
  partyIds: Schema.optionalKey(PartyIds),
  /** The staff accounts that took part. */
  attendees: Schema.optionalKey(Accounts),
  /** The records it is about. */
  relatedTo: Schema.optionalKey(Records),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
};

/** What logging something that happened takes. */
export const LogInput = Schema.Struct({
  ...common,
  /** When it happened: now by default. */
  occurredAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
});

/** What logging something that happened takes. */
export type LogInput = typeof LogInput.Type;

/** What planning something to do takes. */
export const PlanInput = Schema.Struct({
  ...common,
  /** When it is to be done by. */
  dueAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** When to remind its assignee. */
  remindAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** The staff account that is to do it. */
  assignee: Schema.optionalKey(Party.Account),
});

/** What planning something to do takes. */
export type PlanInput = typeof PlanInput.Type;

/** What updating an activity takes. What is left out stays; `None` clears; a list replaces the one there is. */
export const UpdateInput = Schema.Struct({
  /** What was or is to be done. */
  type: Schema.optionalKey(ActivityType),
  /** A line that says what it is about. */
  subject: Schema.optionalKey(Written),
  /** What was said, or is to be done. */
  body: Schema.optionalKey(Schema.OptionFromNullOr(Written)),
  /** When it happened: for one that is done only. */
  occurredAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** When it is to be done by: for one that is planned only. */
  dueAt: Schema.optionalKey(Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)),
  /** When to remind its assignee: for one that is planned only. */
  remindAt: Schema.optionalKey(Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)),
  /** The staff account that is to do it. */
  assignee: Schema.optionalKey(Schema.OptionFromNullOr(Party.Account)),
  /** The parties it is with. */
  partyIds: Schema.optionalKey(PartyIds),
  /** The staff accounts that took part. */
  attendees: Schema.optionalKey(Accounts),
  /** The records it is about. */
  relatedTo: Schema.optionalKey(Records),
  /** The host's own fields, added to those it has. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** The namespaces of the host's fields to remove. */
  removeExtensions: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** What updating an activity takes. */
export type UpdateInput = typeof UpdateInput.Type;

/** What completing an activity takes. */
export const CompleteInput = Schema.Struct({
  /** When it happened: now by default. */
  occurredAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** What came of it, in place of what it said. */
  body: Schema.optionalKey(Written),
});

/** What completing an activity takes. */
export type CompleteInput = typeof CompleteInput.Type;

/**
 * A query over activities: core's `Query` (`eq: { status }`, `in: { type }`,
 * `range` and `sort` by `at`), and conditions of its own. All must hold.
 */
export interface ActivityQuery extends Query.Query<Activity> {
  /** Activities with any of these parties. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Activities this staff account is to do. */
  readonly assignee?: Party.Account;
  /** Activities about this record. */
  readonly relatedTo?: TimelineSource.RecordRef;
  /** Activities due before this time; one that is never due is not. */
  readonly dueBefore?: DateTime.Utc;
  /** Activities whose reminder is to be raised by this time. */
  readonly remindBy?: DateTime.Utc;
}
