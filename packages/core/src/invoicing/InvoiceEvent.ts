/**
 * The events recorded of invoices, each at version 1. A payload carries ids,
 * numbers, days and amounts, never a name, an address or what somebody wrote.
 *
 * {@link Issued} tells the ledger and whoever sends the invoice that there is
 * one, and {@link Voided} that it is taken back.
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
import * as Invoice from "./Invoice.js";

/** What every event says: which invoice, and whose. */
export const Payload = Schema.Struct({
  /** The invoice. */
  invoiceId: Invoice.InvoiceId,
  /** The company that bills. */
  companyId: Tenancy.CompanyId,
  /** The customer. */
  customerId: Party.PartyId,
});

/** What every event says. */
export type Payload = typeof Payload.Type;

/** What every event says of an invoice. */
export const payloadOf = ({
  id,
  companyId,
  customerId,
}: Pick<Invoice.Invoice, "id" | "companyId" | "customerId">): Payload => ({
  invoiceId: id,
  companyId,
  customerId,
});

/** An invoice was drafted. */
export const Created = DomainEvent.make("invoicing.invoice.created", Payload);

/** A draft was changed. */
export const Updated = DomainEvent.make("invoicing.invoice.updated", Payload);

/**
 * An invoice was issued.
 *
 * @example
 * ```ts
 * import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
 *
 * console.log(InvoiceEvent.Issued.type, InvoiceEvent.Issued.version); // "invoicing.invoice.issued" 1
 * ```
 */
export const Issued = DomainEvent.make(
  "invoicing.invoice.issued",
  Schema.Struct({
    ...Payload.fields,
    /** Its number. */
    number: NumberSequence.DocumentNumber,
    /** Its day. */
    date: CalendarDate.CalendarDate,
    /** The day by which all of it is due. */
    dueOn: CalendarDate.CalendarDate,
    /** What the customer owes, with the tax. */
    total: Money.Money,
    /** The tax in it. */
    tax: Money.Money,
    /** `total` in the company's own currency. */
    baseTotal: Money.Money,
  }),
);

/** An invoice that was issued is taken back. */
export const Voided = DomainEvent.make(
  "invoicing.invoice.voided",
  Schema.Struct({
    ...Payload.fields,
    /** The day it is taken back on. */
    on: CalendarDate.CalendarDate,
  }),
);

/** A credit note took some of an invoice off, or no longer does as it was voided. */
export const Credited = DomainEvent.make(
  "invoicing.invoice.credited",
  Schema.Struct({
    ...Payload.fields,
    /** What its credit notes now come to, with the tax. */
    credited: Money.Money,
  }),
);

/**
 * All of an invoice is paid: what its credit notes left of it. Whoever waits
 * for the money, such as to send the goods, may go on.
 */
export const Paid = DomainEvent.make(
  "invoicing.invoice.paid",
  Schema.Struct({
    ...Payload.fields,
    /** The day that the last of it was settled. */
    on: CalendarDate.CalendarDate,
  }),
);

/** An invoice that was paid no longer is, as a payment was taken back or is for something else. */
export const Unpaid = DomainEvent.make("invoicing.invoice.unpaid", Payload);

/** An invoice was archived. */
export const Archived = DomainEvent.make("invoicing.invoice.archived", Payload);

/** An invoice was restored. */
export const Restored = DomainEvent.make("invoicing.invoice.restored", Payload);

/** Every event of this module, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Issued,
  Credited,
  Paid,
  Unpaid,
  Voided,
  Archived,
  Restored,
]);
