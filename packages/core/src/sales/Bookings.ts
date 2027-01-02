/**
 * The report of what customers ordered: what it can be asked for, and what it
 * answers. `./SalesReports` has the service; a program that only asks, such as
 * a browser, needs none of that.
 *
 * See {@link Bookings} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Currency from "../Currency.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import * as Report from "../Report.js";
import * as Line from "./Line.js";

/** Whether an order's prices include tax. */
export const Prices = Schema.Literals(["tax-exclusive", "tax-inclusive"]);

/** Whether an order's prices include tax. */
export type Prices = typeof Prices.Type;

/**
 * What customers ordered: the lines of every order that was confirmed, as
 * they are now, under the day it was confirmed on. Days and months are where
 * the company is. A change to an order changes what it comes to on that day,
 * and what was cancelled is not there. An order on hold is, as the customer
 * agreed to it.
 *
 * Nothing here is converted to another currency, and what includes tax is
 * not added to what does not.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 * import { Bookings } from "@thomasfosterau/effect-biz/sales/Bookings";
 *
 * // What each customer ordered in January, before tax.
 * const isRequest = Schema.is(Schema.toEncoded(Report.requestOf(Bookings)));
 * console.log(
 *   isRequest({
 *     companyId: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 *     dimensions: ["customerId", "currency"],
 *     measures: ["amount"],
 *     in: { month: ["2027-01"], prices: ["tax-exclusive"] },
 *   }),
 * ); // true
 * ```
 */
export const Bookings = /* @__PURE__ */ Report.make("sales.bookings", {
  dimensions: {
    /** The day the order was confirmed. */
    day: CalendarDate.CalendarDate,
    /** The month of that day. */
    month: Report.Month,
    /** Who ordered it. */
    customerId: Party.PartyId,
    /** Who sold it. */
    salesRepId: /* @__PURE__ */ Report.optional(Party.PartyId),
    /** The product; none for a line that is only described. */
    productId: /* @__PURE__ */ Report.optional(Product.ProductId),
    /** The variant of it. */
    variantId: /* @__PURE__ */ Report.optional(Product.VariantId),
    /** How it is fulfilled. */
    kind: Line.Kind,
    /** What the quantity counts. */
    unit: Quantity.UnitCode,
    /** The currency of the order. */
    currency: Currency.CurrencyCode,
    /** Whether the amount includes tax. */
    prices: Prices,
  },
  measures: {
    /** What the lines come to, after every discount. */
    amount: /* @__PURE__ */ Report.sum(["currency", "prices"]),
    /** How much was ordered. */
    quantity: /* @__PURE__ */ Report.sum(["variantId", "unit"]),
    /** How many lines there are. */
    lines: Report.count,
  },
});

/** What customers ordered. */
export type Bookings = typeof Bookings;
