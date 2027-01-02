/**
 * A request for quotation: what several suppliers are asked to price, what
 * each quoted, and which quotes won.
 *
 * | Status | Until |
 * | --- | --- |
 * | `draft` | it is sent to the suppliers it invites |
 * | `sent` | every line is awarded, or it is closed without |
 * | `closed` | for good |
 *
 * See {@link RequestForQuotation} for an example.
 *
 * @module
 */

import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as NumberSequence from "../NumberSequence.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as Schema from "effect/Schema";

/** The entity kind of a request for quotation in events, errors and policies. */
export const ENTITY = "RequestForQuotation";

/** The kind of document that a company's `NumberSequence` numbers requests for quotation by. */
export const documentType: NumberSequence.DocumentType =
  NumberSequence.DocumentType.make("purchasing.rfq");

/** A request for quotation's id. */
export const RequestForQuotationId = Document.RequestForQuotationId;

/** A request for quotation's id. */
export type RequestForQuotationId = typeof RequestForQuotationId.Type;

/** The id of a line of a request for quotation. */
export const LineId = Id.make("RequestForQuotationLineId");

/** The id of a line of a request for quotation. */
export type LineId = typeof LineId.Type;

/** The id of a supplier's quote for a line. */
export const SupplierQuoteId = Id.make("SupplierQuoteId");

/** The id of a supplier's quote for a line. */
export type SupplierQuoteId = typeof SupplierQuoteId.Type;

/** Where a request is in its life. */
export const Status = Schema.Literals(["draft", "sent", "closed"]);

/** Where a request is in its life. */
export type Status = typeof Status.Type;

/** Who won a line. */
export const Award = Schema.Struct({
  /** The quote that won. */
  quoteId: SupplierQuoteId,
  /** Whose it is. */
  supplierId: Party.PartyId,
  /** The draft purchase order it is on. */
  orderId: Document.PurchaseOrderId,
});

/** Who won a line. */
export type Award = typeof Award.Type;

/** Something that suppliers are to price. */
export const RfqLine = Schema.Struct({
  /** Its id. */
  id: LineId,
  /** The variant; `None` for something that is only described. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** What it is. */
  description: Document.Text,
  /** How much of it. */
  quantity: Document.PositiveQuantity,
  /** Where it goes. */
  deliverTo: Schema.OptionFromNullOr(Document.Destination),
  /** The requisition's line it is for. */
  requisition: Schema.OptionFromNullOr(Document.RequisitionLink),
  /** The sales order's line it is for. */
  sales: Schema.OptionFromNullOr(Document.SalesLink),
  /** What its figures are told apart by, such as its cost centre: the lines of its order have them too. */
  dimensions: DimensionSet.Field,
  /** Who won it. */
  award: Schema.OptionFromNullOr(Award),
});

/** Something that suppliers are to price. */
export type RfqLine = typeof RfqLine.Type;

const quoted = {
  /** The line. */
  lineId: LineId,
  /** What one of the line's unit costs. */
  unitPrice: Document.Price,
};

/** What a supplier quoted for a line. */
export const SupplierQuote = Schema.Struct({
  /** Its id. */
  id: SupplierQuoteId,
  /** The supplier. */
  supplierId: Party.PartyId,
  ...quoted,
  /** The least they sell for it, in the line's unit. */
  minimumQuantity: Schema.OptionFromNullOr(Document.PositiveDecimal),
  /** How many days an order takes. */
  leadTimeDays: Schema.OptionFromNullOr(Document.Days),
  /** What bringing all of the line costs. */
  freight: Schema.OptionFromNullOr(Document.Price),
  /** The last day it holds. */
  validUntil: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What else they say. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** When it was entered, and by whom. */
  entered: Schema.Struct({ at: Schema.DateTimeUtcFromString, by: Schema.String }),
});

/** What a supplier quoted for a line. */
export type SupplierQuote = typeof SupplierQuote.Type;

/**
 * A request for quotation.
 *
 * @example
 * ```ts
 * import * as RequestForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestForQuotation";
 *
 * console.log(RequestForQuotation.documentType); // "purchasing.rfq"
 * ```
 */
export class RequestForQuotation extends Schema.Class<
  RequestForQuotation,
  { readonly brand: unique symbol }
>("@effect-biz/purchasing/RequestForQuotation/RequestForQuotation")({
  /** Its id. */
  id: RequestForQuotationId,
  /** The company that is to buy. */
  companyId: Tenancy.CompanyId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** The currency quotes are compared in. */
  currency: Currency.CurrencyCode,
  /** The last day to answer. */
  deadline: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** What the suppliers should know. */
  note: Schema.OptionFromNullOr(Document.Text),
  /** What they are to price. */
  lines: Schema.Array(RfqLine),
  /** The suppliers asked. */
  supplierIds: Schema.Array(Party.PartyId),
  /** What they quoted: one for each supplier and line. */
  quotes: Schema.Array(SupplierQuote),
  /** Where it is in its life. */
  status: Status,
  /** When it was sent. */
  sent: Schema.OptionFromNullOr(Document.Mark),
  /** When it was closed. */
  closed: Schema.OptionFromNullOr(Document.Mark),
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** Something to price that no requisition asks for. */
export const LineInput = Schema.Struct({
  /** The variant. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is, when it is not in the catalogue. */
  description: Schema.optionalKey(Document.Text),
  /** How much of it. */
  quantity: Document.PositiveQuantity,
  /** Where it goes. */
  deliverTo: Schema.optionalKey(Document.Destination),
  /** What its figures are told apart by, such as its cost centre: the lines of its order have them too. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
}).check(
  Schema.makeFilter(
    ({ variantId, description }) =>
      (variantId === undefined) !== (description === undefined) ||
      "Give a variant or a description, and not both",
    {
      identifier: "RfqLineInput",
      title: "Line",
      description: "A variant or a described thing",
      expected: "a variant or a described thing",
    },
  ),
);

/** Something to price that no requisition asks for. */
export type LineInput = typeof LineInput.Type;

/** What a new request is given. */
export const CreateInput = Schema.Struct({
  /** The approved requisitions whose lines are to be priced: all that are not ordered or out for quotation unless given. */
  requisitions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** The requisition. */
        id: Document.PurchaseRequisitionId,
        /** Its lines. */
        lineIds: Schema.optionalKey(
          Schema.Array(Document.RequisitionLineId).check(Schema.isMinLength(1)),
        ),
      }),
    ),
  ),
  /** What else is to be priced. */
  lines: Schema.optionalKey(Schema.Array(LineInput).check(Schema.isMaxLength(Document.maxLines))),
  /** The suppliers to ask. */
  supplierIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  /** The currency to compare in: the company's unless given. */
  currency: Schema.optionalKey(Currency.CurrencyCode),
  /** The last day to answer. */
  deadline: Schema.optionalKey(CalendarDate.CalendarDate),
  /** What the suppliers should know. */
  note: Schema.optionalKey(Document.Text),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new request is given. */
export type CreateInput = typeof CreateInput.Type;

/** What of a draft can change. `None` unsets a field. */
export const UpdateInput = Schema.Struct({
  /** The suppliers to ask, in place of those there are. */
  supplierIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  /** The last day to answer. */
  deadline: Schema.optionalKey(Schema.OptionFromNullOr(CalendarDate.CalendarDate)),
  /** What the suppliers should know. */
  note: Schema.optionalKey(Schema.OptionFromNullOr(Document.Text)),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What of a draft can change. */
export type UpdateInput = typeof UpdateInput.Type;

/** What a supplier answered, in place of what they quoted for the same lines before. */
export const QuoteInput = Schema.Struct({
  /** The supplier: one that was asked. */
  supplierId: Party.PartyId,
  /** What they quote for each line. */
  lines: Schema.Array(
    Schema.Struct({
      ...quoted,
      /** The least they sell for it, in the line's unit. */
      minimumQuantity: Schema.optionalKey(Document.PositiveDecimal),
      /** How many days an order takes. */
      leadTimeDays: Schema.optionalKey(Document.Days),
      /** What bringing all of the line costs. */
      freight: Schema.optionalKey(Document.Price),
      /** The last day it holds. */
      validUntil: Schema.optionalKey(CalendarDate.CalendarDate),
      /** What else they say. */
      note: Schema.optionalKey(Document.Text),
    }),
  ).check(Schema.isMinLength(1)),
});

/** What a supplier answered. */
export type QuoteInput = typeof QuoteInput.Type;

/** Which quotes win. */
export const AwardInput = Schema.Struct({
  /** The winner of each line. */
  lines: Schema.Array(Schema.Struct({ lineId: LineId, quoteId: SupplierQuoteId })).check(
    Schema.isMinLength(1),
  ),
  /** Whether to keep the winners' prices as the suppliers' terms: no unless given. */
  shouldUpdateTerms: Schema.optionalKey(Schema.Boolean),
});

/** Which quotes win. */
export type AwardInput = typeof AwardInput.Type;

/** A quote among the others for its line. */
export const RankedQuote = Schema.Struct({
  /** The quote. */
  quoteId: SupplierQuoteId,
  /** Whose it is. */
  supplierId: Party.PartyId,
  /** How much an order would be for: what is wanted, or their minimum. */
  quantity: Quantity.Quantity,
  /** What one costs with its share of the freight, in the request's currency. */
  landedPrice: Money.Money,
  /** What all of it costs with the freight, in the currency they quoted in. */
  total: Money.Money,
  /** How many days an order takes. */
  leadTimeDays: Schema.OptionFromNullOr(Document.Days),
  /** Whether it holds no more. */
  isExpired: Schema.Boolean,
});

/** A quote among the others for its line. */
export type RankedQuote = typeof RankedQuote.Type;

/** The quotes for a line, the best first. */
export const Comparison = Schema.Struct({
  /** The line. */
  lineId: LineId,
  /** The quotes for it. */
  quotes: Schema.Array(RankedQuote),
});

/** The quotes for a line, the best first. */
export type Comparison = typeof Comparison.Type;

/** Which requests to find: those that meet every condition given. */
export interface RequestForQuotationQuery extends Query.Query<RequestForQuotation> {
  /** Any of these suppliers was asked. */
  readonly supplierIds?: ReadonlyArray<string>;
}
