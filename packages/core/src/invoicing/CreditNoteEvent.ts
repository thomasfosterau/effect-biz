/**
 * The events recorded of credit notes, each at version 1. A payload carries
 * ids, numbers, days and amounts, never a name, an address or what somebody
 * wrote.
 *
 * See {@link Issued} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Tenancy from "../Tenancy.js";
import * as CreditNote from "./CreditNote.js";
import * as Invoice from "./Invoice.js";

/** What every event says: which credit note, of which invoice, and whose. */
export const Payload = Schema.Struct({
  /** The credit note. */
  creditNoteId: CreditNote.CreditNoteId,
  /** The invoice it is for. */
  invoiceId: Invoice.InvoiceId,
  /** The company that credits. */
  companyId: Tenancy.CompanyId,
  /** The customer. */
  customerId: Party.PartyId,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of a credit note. */
export const payloadOf = ({
  id,
  invoiceId,
  companyId,
  customerId,
}: Pick<CreditNote.CreditNote, "id" | "invoiceId" | "companyId" | "customerId">): Payload => ({
  creditNoteId: id,
  invoiceId,
  companyId,
  customerId,
});

/** A credit note was drafted. */
export const Created = DomainEvent.make("invoicing.credit-note.created", Payload);

/** A draft was changed. */
export const Updated = DomainEvent.make("invoicing.credit-note.updated", Payload);

/**
 * A credit note was issued.
 *
 * @example
 * ```ts
 * import * as CreditNoteEvent from "@thomasfosterau/effect-biz/invoicing/CreditNoteEvent";
 *
 * console.log(CreditNoteEvent.Issued.type); // "invoicing.credit-note.issued"
 * ```
 */
export const Issued = DomainEvent.make(
  "invoicing.credit-note.issued",
  Schema.Struct({
    ...Payload.fields,
    /** Its number. */
    number: NumberSequence.DocumentNumber,
    /** Its day. */
    date: CalendarDate.CalendarDate,
    /** What the customer no longer owes, with the tax. */
    total: Money.Money,
    /** The tax in it. */
    tax: Money.Money,
    /** `total` in the company's own currency. */
    baseTotal: Money.Money,
  }),
);

/** A credit note that was issued is taken back. */
export const Voided = DomainEvent.make(
  "invoicing.credit-note.voided",
  Schema.Struct({
    ...Payload.fields,
    /** The day it is taken back on. */
    on: CalendarDate.CalendarDate,
  }),
);

/** A credit note was archived. */
export const Archived = DomainEvent.make("invoicing.credit-note.archived", Payload);

/** A credit note was restored. */
export const Restored = DomainEvent.make("invoicing.credit-note.restored", Payload);

/** Every event of credit notes, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Issued,
  Voided,
  Archived,
  Restored,
]);
