/**
 * A quotation: what a customer is offered, at which prices and until when.
 *
 * It is written as a draft, sent, and then accepted, declined or left to
 * expire. One that was sent changes only as a new revision, and keeps what
 * each earlier one said.
 *
 * See {@link isExpired} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Party from "../party/Party.js";
import type * as Query from "../Query.js";
import * as Fields from "./internal/fields.js";
import * as Line from "./Line.js";

/** The entity's type, as events and authorization name it. */
export const ENTITY = "Quotation";

/** The document type a company's number sequence for quotations is defined for. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("sales.quotation");

/** The id of a quotation. */
export const QuotationId = Fields.QuotationId;

/** The id of a quotation. */
export type QuotationId = typeof QuotationId.Type;

/** Where a quotation is in its life. */
export const Status = Schema.Literals(["draft", "sent", "accepted", "declined", "expired"]);

/** Where a quotation is in its life. */
export type Status = typeof Status.Type;

/** When something was done, by whom and why. */
export const Mark = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
  /** Why, when they said. */
  reason: Schema.OptionFromNullOr(Line.Text),
});

/** When something was done, by whom and why. */
export type Mark = typeof Mark.Type;

const offer = {
  /** What is offered. */
  lines: Schema.Array(Line.Line),
  /** What the lines come to. */
  totals: Fields.documentFields.totals,
  /** What staff took off the whole of it. */
  discount: Fields.documentFields.discount,
  /** The day it is priced on. */
  pricedOn: CalendarDate.CalendarDate,
  /** The last day it can be accepted. */
  validUntil: CalendarDate.CalendarDate,
  /** The terms it is offered on. */
  terms: Schema.OptionFromNullOr(Line.Text),
  /** Where it is in its life. */
  status: Status,
  /** When it was sent, and by whom. */
  sent: Schema.OptionFromNullOr(Mark),
  /** When it was accepted, declined or found to have expired. */
  closed: Schema.OptionFromNullOr(Mark),
};

/** What an earlier revision of a quotation said, as it was when it was revised. */
export class Revision extends Schema.Class<Revision, { readonly brand: unique symbol }>(
  "@effect-biz/sales/Quotation/Revision",
)({
  ...offer,
  /** Which it was, from 1. */
  revision: Audit.Version,
  /** When it was revised. */
  revisedAt: Schema.DateTimeUtcFromString,
  /** The id of who revised it. */
  revisedBy: Schema.String,
}) {}

/** A quotation. */
export class Quotation extends Schema.Class<Quotation, { readonly brand: unique symbol }>(
  "@effect-biz/sales/Quotation/Quotation",
)({
  ...Fields.documentFields,
  ...offer,
  /** Its id. */
  id: QuotationId,
  /** Its number, which every revision keeps. */
  number: NumberSequence.DocumentNumber,
  /** Which revision this is, from 1. */
  revision: Audit.Version,
  /** The revisions before this one, oldest first. */
  revisions: Schema.Array(Revision),
  /** The order it became. */
  orderId: Schema.OptionFromNullOr(Fields.SalesOrderId),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/**
 * Whether a quotation's last day has passed.
 *
 * @example
 * ```ts
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
 *
 * const validUntil = CalendarDate.CalendarDate.make("2026-07-31");
 * console.log(Quotation.isExpired({ validUntil }, validUntil)); // false
 * console.log(Quotation.isExpired({ validUntil }, CalendarDate.addDays(validUntil, 1))); // true
 * ```
 */
export const isExpired = (
  { validUntil }: Pick<Quotation, "validUntil">,
  today: CalendarDate.CalendarDate,
): boolean => today > validUntil;

const own = {
  /** The last day it can be accepted: the host's number of days from today unless given. */
  validUntil: Schema.optionalKey(CalendarDate.CalendarDate),
};

/** What a new quotation is given. */
export const CreateInput = Schema.Struct({
  ...Fields.createFields,
  ...own,
  /** The terms it is offered on. */
  terms: Schema.optionalKey(Line.Text),
});

/** What a new quotation is given. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a draft: a field left out stays as it is, and `None` unsets one. */
export const UpdateInput = Schema.Struct({
  ...Fields.updateFields,
  ...own,
  /** The terms it is offered on. */
  terms: Schema.optionalKey(Schema.OptionFromNullOr(Line.Text)),
});

/** What to change of a draft. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which quotations to find: those that meet every condition given. */
export interface QuotationQuery extends Query.Query<Quotation> {
  /** Any of these is the customer, the contact, or who pays or receives it. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Any of these sells it. */
  readonly salesRepIds?: ReadonlyArray<Party.PartyId>;
  /** It came of any of these opportunities. */
  readonly opportunityIds?: ReadonlyArray<string>;
}
