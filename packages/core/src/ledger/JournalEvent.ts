/**
 * The events recorded of journals, each at version 1. A payload carries ids
 * and dates, never what a journal says or what it comes to.
 *
 * See {@link Posted} for an example.
 *
 * @module
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as EntityRef from "../EntityRef.js";
import * as Tenancy from "../Tenancy.js";
import * as Journal from "./Journal.js";

const Named = Schema.Struct({
  journalId: Journal.JournalId,
  companyId: Tenancy.CompanyId,
  /** The day it counts on. */
  date: CalendarDate.CalendarDate,
  /** The document that a module recorded it for. */
  source: Schema.OptionFromNullOr(EntityRef.EntityRef),
  /** The journal that it takes back. */
  reversesId: Schema.OptionFromNullOr(Journal.JournalId),
});

/** What every event says of a journal. */
export const payloadOf = (
  each: Pick<Journal.Journal, "id" | "companyId" | "date" | "source" | "reversesId">,
): typeof Named.Type => ({
  journalId: each.id,
  companyId: each.companyId,
  date: each.date,
  source: each.source,
  reversesId: each.reversesId,
});

/**
 * A journal is in the ledger.
 *
 * @example
 * ```ts
 * import * as JournalEvent from "@thomasfosterau/effect-biz/ledger/JournalEvent";
 *
 * console.log(JournalEvent.Posted.type); // "ledger.journal.posted"
 * ```
 */
export const Posted = DomainEvent.make("ledger.journal.posted", Named);

/** There is a new draft of a journal. */
export const Created = DomainEvent.make("ledger.journal.created", Named);

/** A draft changed. */
export const Updated = DomainEvent.make("ledger.journal.updated", Named);

/** A draft was cancelled. */
export const Cancelled = DomainEvent.make("ledger.journal.cancelled", Named);

/** The events of journals for `AuditTrail.subscriber`; one that takes another back is in the trail of both. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = [
  AuditTrail.tracked(Created),
  AuditTrail.tracked(Updated),
  AuditTrail.tracked(Cancelled),
  AuditTrail.tracked(Posted, {
    touches: ({ reversesId }) =>
      Option.toArray(
        Option.map(reversesId, (entityId) => ({ entityKind: Journal.ENTITY, entityId })),
      ),
  }),
];
