/**
 * What a document that bills a customer is made of: its lines, and who
 * issued it.
 *
 * See {@link LineInput} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Product from "../catalogue/Product.js";
import * as DimensionSet from "../DimensionSet.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Identifier from "../Identifier.js";
import * as Money from "../Money.js";
import * as Quantity from "../Quantity.js";
import * as TaxCode from "../tax/TaxCode.js";

/** The most lines a document may have. */
export const maxLines = 500;

/** Text that is not blank and has no space around it. */
export const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Text somebody wrote. */
export type Text = typeof Text.Type;

/** An amount of zero or more. */
export const Price = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "BilledAmount",
    title: "Billed amount",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

/** A quantity greater than zero. */
export const PositiveQuantity = Quantity.Quantity.check(
  Schema.makeFilter(({ amount }: Quantity.Quantity) => BigDecimal.isPositive(amount), {
    identifier: "BilledQuantity",
    title: "Billed quantity",
    description: "A quantity greater than zero",
    expected: "a quantity greater than zero",
  }),
);

/** When something was done, by whom, and why. */
export const Mark = Schema.Struct({
  /** When. */
  at: Schema.DateTimeUtcFromString,
  /** The id of who did it. */
  by: Schema.String,
  /** Why, where they said. */
  reason: Schema.OptionFromNullOr(Text),
});

/** When something was done, by whom, and why. */
export type Mark = typeof Mark.Type;

/** The line of another document, such as a sales order, that a line bills. Invoicing names it and never reads it. */
export const LineSource = Schema.Struct({
  /** The document. */
  document: EntityRef.EntityRef,
  /** Its line. */
  lineId: Schema.NonEmptyString,
});

/** The line of another document that a line bills. */
export type LineSource = typeof LineSource.Type;

/** What asked for a document, as the module that raises it names it: one document answers each. */
export const RequestKey = Text.check(Schema.isMaxLength(200)).annotate({
  identifier: "BillingRequestKey",
  title: "Request key",
  description: "What asked for the document, as the module that raises it names it",
});

/** What asked for a document. */
export type RequestKey = typeof RequestKey.Type;

/** The id of a line. */
export const LineId = Id.make("InvoiceLineId");

/** The id of a line. */
export type LineId = typeof LineId.Type;

/** A line of a document. */
export class Line extends Schema.Class<Line, { readonly brand: unique symbol }>(
  "@effect-biz/invoicing/Document/Line",
)({
  /** Its id. */
  id: LineId,
  /** The variant billed; `None` for a line that is only described. */
  variantId: Schema.OptionFromNullOr(Product.VariantId),
  /** The variant's product. */
  productId: Schema.OptionFromNullOr(Product.ProductId),
  /** The business's code of the variant, as it was. */
  sku: Schema.OptionFromNullOr(Schema.String),
  /** What it is, for the customer. */
  description: Text,
  /** How much of it, where that is counted. */
  quantity: Schema.OptionFromNullOr(PositiveQuantity),
  /** The price of one of the quantity's unit. */
  unitPrice: Schema.OptionFromNullOr(Price),
  /** What it comes to, in whole minor units: with the tax or without, as the document's prices are. */
  amount: Price,
  /** Its tax category, which the company's rules may give a tax code. */
  taxCategory: Schema.OptionFromNullOr(Text),
  /** Its tax code, in place of what the rules give. */
  taxCodeId: Schema.OptionFromNullOr(TaxCode.TaxCodeId),
  /** The code that decides which ledger accounts it is posted to. */
  accountCategory: Schema.OptionFromNullOr(Text),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: DimensionSet.Field,
  /** What it bills. */
  source: Schema.OptionFromNullOr(LineSource),
}) {}

/**
 * A line to bill: a variant from the catalogue, or a `description` of
 * something that is not in it, for an `amount` or a `quantity` at a
 * `unitPrice`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
 *
 * const decode = Schema.decodeUnknownOption(Document.LineInput);
 * const unitPrice = { amount: "95", currency: "AUD" };
 * console.log(decode({ description: "Installation", amount: unitPrice })._tag); // "Some"
 * // Nothing says how many hours.
 * console.log(decode({ description: "Installation", unitPrice })._tag); // "None"
 * ```
 */
export const LineInput = Schema.Struct({
  /** The variant billed. */
  variantId: Schema.optionalKey(Product.VariantId),
  /** What it is: the product's name unless given. */
  description: Schema.optionalKey(Text),
  /** How much of it. */
  quantity: Schema.optionalKey(PositiveQuantity),
  /** The price of one of the quantity's unit. */
  unitPrice: Schema.optionalKey(Price),
  /** What it comes to, where that is not the quantity at the price, as after a discount. */
  amount: Schema.optionalKey(Price),
  /** Its tax category: the product's unless given. */
  taxCategory: Schema.optionalKey(Text),
  /** Its tax code, in place of what the company's rules give. */
  taxCodeId: Schema.optionalKey(TaxCode.TaxCodeId),
  /** The code that decides which ledger accounts it is posted to: the product's unless given. */
  accountCategory: Schema.optionalKey(Text),
  /** What else its figures are told apart by, such as a cost centre or a project. */
  dimensions: Schema.optionalKey(DimensionSet.DimensionSet),
  /** What it bills. */
  source: Schema.optionalKey(LineSource),
}).check(
  Schema.makeFilter(
    ({ variantId, description, quantity, unitPrice, amount }) => {
      if (variantId === undefined && description === undefined) {
        return "Give a variant or a description";
      }
      return (
        amount !== undefined ||
        (quantity !== undefined && unitPrice !== undefined) ||
        "Give an amount, or a quantity and the price of one"
      );
    },
    {
      identifier: "InvoiceLineInput",
      title: "Line",
      description: "A variant or a described thing, with what it comes to",
      expected: "a variant or a described thing with what it comes to",
    },
  ),
);

/** A line to bill. */
export type LineInput = typeof LineInput.Type;

/** The lines of a document, as a command gives them. */
export const Lines = Schema.Array(LineInput).check(Schema.isMaxLength(maxLines));

/** The lines of a document, as a command gives them. */
export type Lines = typeof Lines.Type;

/** The company that issued a document, as it was. */
export const Issuer = Schema.Struct({
  /** Its registered legal name. */
  legalName: Schema.NonEmptyString,
  /** The name it trades under, when that differs. */
  tradingName: Schema.OptionFromNullOr(Schema.NonEmptyString),
  /** Its registrations. */
  registrations: Schema.Array(Identifier.Identifier),
});

/** The company that issued a document. */
export type Issuer = typeof Issuer.Type;
