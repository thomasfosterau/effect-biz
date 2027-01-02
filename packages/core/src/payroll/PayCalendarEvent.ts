/**
 * The events a pay calendar's commands record, each at version 1. A payload
 * carries ids, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Schema from "effect/Schema";
import * as PayCalendar from "./PayCalendar.js";

/** What every event of a pay calendar carries. */
export const Payload = Schema.Struct({
  /** The pay calendar. */
  payCalendarId: PayCalendar.PayCalendarId,
});

/** What every event of a pay calendar carries. */
export type Payload = typeof Payload.Type;

/** The payload of a pay calendar's events. */
export const payloadOf = ({ id }: Pick<PayCalendar.PayCalendar, "id">): Payload => ({
  payCalendarId: id,
});

/**
 * A pay calendar was created.
 *
 * @example
 * ```ts
 * import * as PayCalendarEvent from "@thomasfosterau/effect-biz/payroll/PayCalendarEvent";
 *
 * console.log(PayCalendarEvent.Created.type, PayCalendarEvent.Created.version); // "payroll.pay-calendar.created" 1
 * ```
 */
export const Created = DomainEvent.make("payroll.pay-calendar.created", Payload);

/** A pay calendar was updated. */
export const Updated = DomainEvent.make("payroll.pay-calendar.updated", Payload);

/** A pay calendar was archived. */
export const Archived = DomainEvent.make("payroll.pay-calendar.archived", Payload);

/** A pay calendar was restored. */
export const Restored = DomainEvent.make("payroll.pay-calendar.restored", Payload);

/** Every event of a pay calendar, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
