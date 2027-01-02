/**
 * The tax codes of a company that is registered for GST, which rules give a
 * line its code, and where the activity statement has what is in each.
 *
 * A code says two things that its rate alone does not: whether a sale is an
 * export, GST-free or input-taxed, and whether a purchase is a capital one.
 * `./Starter` creates them for a company.
 *
 * See {@link reportedAt} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Decimal from "../Decimal.js";
import * as Percentage from "../Percentage.js";
import type * as Settings from "../tax/Settings.js";
import type * as TaxCode from "../tax/TaxCode.js";

/**
 * A label of the activity statement that has what was sold or bought: `G1`
 * all sales, `G2` exports, `G3` other GST-free sales, `G10` capital purchases
 * and `G11` other purchases.
 */
export const AmountLabel = Schema.Literals(["G1", "G2", "G3", "G10", "G11"]);

/** A label of the activity statement that has what was sold or bought. */
export type AmountLabel = typeof AmountLabel.Type;

/** A tax code, and the labels that have what is sold or bought under it. */
export interface GstCode extends Omit<TaxCode.CreateInput, "rates"> {
  /** Where the activity statement has it: nowhere, for what is outside GST. */
  readonly labels: ReadonlyArray<AmountLabel>;
}

// What goes at G1 to G3: ato.gov.au, "Complete your BAS", step 1, and at G10 and G11: steps 3 and 4,
// which has purchases without GST, and those for input-taxed sales, at G10 and G11 too.
/** Every code, by what it is for. */
export const codes = {
  /** Most of what is sold in Australia. */
  sale: {
    code: "GST",
    name: "GST on sales",
    use: "sales",
    kind: "taxable",
    labels: ["G1"],
  },
  /** Goods sent out of Australia in time, without the freight and insurance. */
  exported: {
    code: "EXPORT",
    name: "Exports of goods",
    use: "sales",
    kind: "zero-rated",
    labels: ["G1", "G2"],
  },
  /** Basic food, most health, education and childcare, services for abroad, freight of exports. */
  freeSale: {
    code: "GST-FREE",
    name: "Other GST-free sales",
    use: "sales",
    kind: "zero-rated",
    labels: ["G1", "G3"],
  },
  /** Residential rent, interest and other financial supplies. */
  inputTaxedSale: {
    code: "INPUT-TAXED",
    name: "Input-taxed sales",
    use: "sales",
    kind: "exempt",
    labels: ["G1"],
  },
  /** What is no sale for GST: gifts, grants for nothing in return, sales not connected with Australia. */
  outsideSale: {
    code: "OUTSIDE-GST",
    name: "Received outside GST",
    use: "sales",
    kind: "exempt",
    labels: [],
  },
  /** What was bought with GST that is claimed back. */
  purchase: {
    code: "GST-PAID",
    name: "GST on purchases",
    use: "purchases",
    kind: "taxable",
    labels: ["G11"],
  },
  /** The same, of equipment, vehicles, land and buildings. */
  capitalPurchase: {
    code: "GST-PAID-CAPITAL",
    name: "GST on capital purchases",
    use: "purchases",
    kind: "taxable",
    labels: ["G10"],
  },
  /** What was bought without GST in the price: GST-free, or from somebody not registered. */
  freePurchase: {
    code: "NO-GST-PAID",
    name: "Purchases without GST",
    use: "purchases",
    kind: "zero-rated",
    labels: ["G11"],
  },
  /** The same, of capital purchases. */
  freeCapitalPurchase: {
    code: "NO-GST-PAID-CAPITAL",
    name: "Capital purchases without GST",
    use: "purchases",
    kind: "zero-rated",
    labels: ["G10"],
  },
  /** What was bought to make input-taxed sales: its line is the whole price, with the GST in it. */
  unclaimedPurchase: {
    code: "NOT-CLAIMED",
    name: "Purchases with GST that can't be claimed",
    use: "purchases",
    kind: "exempt",
    labels: ["G11"],
  },
  /** The same, of capital purchases. */
  unclaimedCapitalPurchase: {
    code: "NOT-CLAIMED-CAPITAL",
    name: "Capital purchases with GST that can't be claimed",
    use: "purchases",
    kind: "exempt",
    labels: ["G10"],
  },
  /** What is no purchase for GST: wages, stamp duty, gifts, fines. */
  outsidePurchase: {
    code: "OUTSIDE-GST-PAID",
    name: "Paid outside GST",
    use: "purchases",
    kind: "exempt",
    labels: [],
  },
} as const satisfies Record.ReadonlyRecord<string, GstCode>;

/** What a code is for, as {@link codes} names it. */
export type Name = keyof typeof codes;

/** The rate by date: 10% since GST began (A New Tax System (Goods and Services Tax) Act 1999, s 9-70). */
export const rates: ReadonlyArray<TaxCode.DatedRate> = [
  {
    from: CalendarDate.CalendarDate.make("2000-07-01"),
    percentage: new Percentage.Percentage({ value: Decimal.make("10") }),
  },
];

/** What `TaxCodes.create` takes to make a code. */
export const inputOf = ({ code, name, use, kind }: GstCode): TaxCode.CreateInput => ({
  code,
  name,
  use,
  kind,
  ...(kind === "taxable" && { rates }),
});

/** A rule of `TaxSettings`, with what its code is for in place of an id. */
export interface RuleFor extends Omit<Settings.Rule, "taxCodeId"> {
  /** What the code is for. */
  readonly code: Name;
}

/**
 * Which code a line gets that names none, by the customer's or supplier's
 * `taxTreatment` and then the line's tax category. Everything else sold or
 * bought has GST.
 */
export const rules: ReadonlyArray<RuleFor> = [
  { use: "sales", code: "sale" },
  { use: "sales", treatment: "export", code: "exported" },
  { use: "sales", category: "gst-free", code: "freeSale" },
  { use: "sales", category: "input-taxed", code: "inputTaxedSale" },
  { use: "sales", category: "outside-gst", code: "outsideSale" },
  // An export of what is no sale for GST, or is input-taxed, is no more of one.
  { use: "sales", treatment: "export", category: "outside-gst", code: "outsideSale" },
  { use: "sales", treatment: "export", category: "input-taxed", code: "inputTaxedSale" },
  // GST-free at home too, and not goods: freight of an export, or a service.
  { use: "sales", treatment: "export", category: "service", code: "freeSale" },
  { use: "purchases", code: "purchase" },
  { use: "purchases", category: "capital", code: "capitalPurchase" },
  { use: "purchases", category: "gst-free", code: "freePurchase" },
  { use: "purchases", category: "input-taxed", code: "freePurchase" },
  { use: "purchases", category: "outside-gst", code: "outsidePurchase" },
  { use: "purchases", treatment: "not-registered", code: "freePurchase" },
  {
    use: "purchases",
    treatment: "not-registered",
    category: "capital",
    code: "freeCapitalPurchase",
  },
  {
    use: "purchases",
    treatment: "not-registered",
    category: "outside-gst",
    code: "outsidePurchase",
  },
];

/** The labels of each tax code, by the code itself. */
export type Labels = Record.ReadonlyRecord<string, ReadonlyArray<AmountLabel>>;

/** The labels of the {@link codes}, to add a company's own codes to. */
export const labels: Labels = Record.fromEntries(
  Array.map(Record.values(codes), ({ code, labels: each }) => [code, each] as const),
);

/**
 * The labels that have what is sold or bought under a code: `None` for a code
 * that nobody has said this of.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as GstCodes from "@thomasfosterau/effect-biz/au/GstCodes";
 *
 * const labels = { ...GstCodes.labels, "SECOND-HAND": ["G11"] } as const;
 *
 * console.log(Option.getOrThrow(GstCodes.reportedAt(labels, "EXPORT"))); // ["G1", "G2"]
 * console.log(Option.isNone(GstCodes.reportedAt(labels, "VAT"))); // true
 * ```
 */
export const reportedAt = (all: Labels, code: string): Option.Option<ReadonlyArray<AmountLabel>> =>
  Record.get(all, code);
