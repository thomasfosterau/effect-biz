/**
 * The events an activity's commands record, each at version 1. None carries
 * its subject or body.
 *
 * See {@link ReminderDue} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Extension from "../Extension.js";
import * as Party from "../party/Party.js";
import * as Schema from "effect/Schema";
import * as Activity from "./Activity.js";

/** What every event says. */
const Named = Schema.Struct({
  activityId: Activity.ActivityId,
  type: Activity.ActivityType,
  partyIds: Schema.Array(Party.PartyId),
});

/** What creating one also says. */
const Entered = Schema.Struct({ ...Named.fields, extensions: Extension.Extensions });

/** Something that happened was logged. */
export const Logged = DomainEvent.make("crm.activity.logged", Entered);

/** Something to do was planned. */
export const Planned = DomainEvent.make("crm.activity.planned", Entered);

/** An activity's fields changed: which, and not to what. */
export const Updated = DomainEvent.make(
  "crm.activity.updated",
  Schema.Struct({ ...Named.fields, changed: Schema.Array(Schema.String) }),
);

/** Something planned was done. */
export const Completed = DomainEvent.make("crm.activity.completed", Named);

/** Something planned will not be done. */
export const Cancelled = DomainEvent.make("crm.activity.cancelled", Named);

/** Something done or cancelled is to be done after all. */
export const Reopened = DomainEvent.make("crm.activity.reopened", Named);

/**
 * It is time to remind the assignee of something planned: a host's
 * subscriber sends the notification.
 *
 * @example
 * ```ts
 * import * as ActivityEvent from "@thomasfosterau/effect-biz/crm/ActivityEvent";
 *
 * console.log(ActivityEvent.ReminderDue.type); // "crm.activity.reminder-due"
 * ```
 */
export const ReminderDue = DomainEvent.make(
  "crm.activity.reminder-due",
  Schema.Struct({
    ...Named.fields,
    assignee: Schema.OptionFromNullOr(Party.Account),
    dueAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  }),
);

/** An activity was archived. */
export const Archived = DomainEvent.make("crm.activity.archived", Named);

/** An archived activity was restored. */
export const Restored = DomainEvent.make("crm.activity.restored", Named);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Logged,
  Planned,
  Updated,
  Completed,
  Cancelled,
  Reopened,
  ReminderDue,
  Archived,
  Restored,
]);
