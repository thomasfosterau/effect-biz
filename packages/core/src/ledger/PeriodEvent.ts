/**
 * The events recorded of a company's periods and years, each at version 1. A
 * payload carries ids and days.
 *
 * See {@link Closed} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Journal from "./Journal.js";

const { CompanyId: companyId } = Tenancy;

const UpTo = Schema.Struct({
  companyId,
  /** The last day of the last of them. */
  to: CalendarDate.CalendarDate,
});

const Onward = Schema.Struct({
  companyId,
  /** The first day of the first of them. */
  from: CalendarDate.CalendarDate,
});

const Year = Schema.Struct({
  companyId,
  /** Its first day. */
  from: CalendarDate.CalendarDate,
  /** Its last day. */
  to: CalendarDate.CalendarDate,
  /** The journal that closed it, or that took that one back, if there was anything in it. */
  journalId: Schema.OptionFromNullOr(Journal.JournalId),
});

/**
 * Every period up to a day is closed.
 *
 * @example
 * ```ts
 * import * as PeriodEvent from "@thomasfosterau/effect-biz/ledger/PeriodEvent";
 *
 * console.log(PeriodEvent.Closed.type); // "ledger.periods.closed"
 * ```
 */
export const Closed = DomainEvent.make("ledger.periods.closed", UpTo);

/** Every period from a day is open again. */
export const Reopened = DomainEvent.make("ledger.periods.reopened", Onward);

/** Every period up to a day is locked. */
export const Locked = DomainEvent.make("ledger.periods.locked", UpTo);

/** Every period from a day is no longer locked. */
export const Unlocked = DomainEvent.make("ledger.periods.unlocked", Onward);

/** A fiscal year was closed. */
export const YearClosed = DomainEvent.make("ledger.year.closed", Year);

/** A fiscal year that was closed is not any more. */
export const YearReopened = DomainEvent.make("ledger.year.reopened", Year);

/** The company chose something else of how it closes. */
export const Configured = DomainEvent.make("ledger.books.configured", Schema.Struct({ companyId }));

const touches = ({ journalId }: typeof Year.Type) =>
  Option.toArray(Option.map(journalId, (entityId) => ({ entityKind: Journal.ENTITY, entityId })));

/** The events of periods for `AuditTrail.subscriber`; that of a year is in the trail of its journal too. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Closed,
  Reopened,
  Locked,
  Unlocked,
  AuditTrail.tracked(YearClosed, { touches }),
  AuditTrail.tracked(YearReopened, { touches }),
  Configured,
]);
