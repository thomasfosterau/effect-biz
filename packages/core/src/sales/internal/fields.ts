/** What a quotation and an order have in common. */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../../CalendarDate.js";
import * as Quote from "../../catalogue/Quote.js";
import * as Currency from "../../Currency.js";
import * as Extension from "../../Extension.js";
import * as Id from "../../Id.js";
import * as Party from "../../party/Party.js";
import * as PartySnapshot from "../../party/PartySnapshot.js";
import * as PaymentTerm from "../../payment-terms/PaymentTerm.js";
import * as Tenancy from "../../Tenancy.js";
import * as Line from "../Line.js";

export const QuotationId = Id.make("QuotationId");

export const SalesOrderId = Id.make("SalesOrderId");

export const SalesReturnId = Id.make("SalesReturnId");

/** An opportunity of the CRM's, which sales names and never reads. */
export const OpportunityId = Id.make("OpportunityId");

/** The fields of both documents, but for the lines. */
export const documentFields = {
  /** The company that sells. */
  companyId: Tenancy.CompanyId,
  /** The customer. */
  customerId: Party.PartyId,
  /** Whom to speak to there. */
  contactId: Schema.OptionFromNullOr(Party.PartyId),
  /** Who sells it. */
  salesRepId: Schema.OptionFromNullOr(Party.PartyId),
  /** The CRM's opportunity it came of. */
  opportunityId: Schema.OptionFromNullOr(OpportunityId),
  /** Who pays, as they were. */
  billTo: PartySnapshot.PartySnapshot,
  /** Who receives it, as they were. */
  shipTo: PartySnapshot.PartySnapshot,
  /** The currency of every price. */
  currency: Currency.CurrencyCode,
  /** Whether prices include tax. */
  isTaxInclusive: Schema.Boolean,
  /** The day it is priced on. */
  pricedOn: CalendarDate.CalendarDate,
  /** The channel it is sold through, which price lists may be for. */
  channel: Schema.OptionFromNullOr(Line.Text),
  /** The code of the payment terms that say when it is to be paid. */
  paymentTerms: Schema.OptionFromNullOr(PaymentTerm.Code),
  /** What staff took off the whole of it. */
  discount: Schema.OptionFromNullOr(Line.Discount),
  /** What the lines come to. */
  totals: Line.Totals,
  /** How the discount rules for the whole of it applied, for staff. */
  steps: Schema.Array(Quote.Step),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
};

const Document = Schema.Struct({ ...documentFields, lines: Schema.Array(Line.Line) });

/** What a quotation and an order have in common. */
export type Document = typeof Document.Type;

/** What a new document of either kind is given. */
export const createFields = {
  /** The customer. */
  customerId: Party.PartyId,
  /** Whom to speak to there. */
  contactId: Schema.optionalKey(Party.PartyId),
  /** Who sells it: the one the customer's profile names unless given. */
  salesRepId: Schema.optionalKey(Party.PartyId),
  /** The CRM's opportunity it came of. */
  opportunityId: Schema.optionalKey(OpportunityId),
  /** Who pays, when that is not the customer. */
  billToId: Schema.optionalKey(Party.PartyId),
  /** Who receives it, when that is not the customer. */
  shipToId: Schema.optionalKey(Party.PartyId),
  /** The currency: the customer's, or the company's, unless given. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** Whether prices include tax: as the price lists do unless given, and without it when there are no lines. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** The channel it is sold through. */
  channel: Schema.optionalKey(Line.Text),
  /** The code of the payment terms that say when it is to be paid: the customer's unless given. */
  paymentTerms: Schema.optionalKey(PaymentTerm.Code),
  /** What staff take off the whole of it. */
  discount: Schema.optionalKey(Line.Discount),
  /** What is sold. */
  lines: Schema.optionalKey(Schema.Array(Line.LineInput).check(Schema.isMaxLength(Line.maxLines))),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
};

const CreateInput = Schema.Struct(createFields);

/** What a new document of either kind is given. */
export type CreateInput = typeof CreateInput.Type;

/** What of a draft of either kind can change, besides its lines. `None` unsets a field. */
export const updateFields = {
  /** Whom to speak to there. */
  contactId: Schema.optionalKey(Schema.OptionFromNullOr(Party.PartyId)),
  /** Who sells it. */
  salesRepId: Schema.optionalKey(Schema.OptionFromNullOr(Party.PartyId)),
  /** The CRM's opportunity it came of. */
  opportunityId: Schema.optionalKey(Schema.OptionFromNullOr(OpportunityId)),
  /** Who pays. */
  billToId: Schema.optionalKey(Party.PartyId),
  /** Who receives it. */
  shipToId: Schema.optionalKey(Party.PartyId),
  /** Whether prices include tax. */
  isTaxInclusive: Schema.optionalKey(Schema.Boolean),
  /** The channel it is sold through. */
  channel: Schema.optionalKey(Schema.OptionFromNullOr(Line.Text)),
  /** The code of the payment terms that say when it is to be paid. */
  paymentTerms: Schema.optionalKey(Schema.OptionFromNullOr(PaymentTerm.Code)),
  /** What staff take off the whole of it. */
  discount: Schema.optionalKey(Schema.OptionFromNullOr(Line.Discount)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
};

const UpdateInput = Schema.Struct(updateFields);

/** What of a draft of either kind can change. */
export type UpdateInput = typeof UpdateInput.Type;
