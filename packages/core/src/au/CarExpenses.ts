/**
 * The tax office's rate for a kilometre driven for work in somebody's own car,
 * by income year, which begins on 1 July.
 *
 * See {@link rateOn} for an example.
 *
 * @module
 */

import * as HashMap from "effect/HashMap";
import type * as Option from "effect/Option";
import * as CalendarDate from "../CalendarDate.js";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Money from "../Money.js";

const perKilometre = (dollars: string): Money.Money =>
  Money.make(Decimal.make(dollars), Currency.make("AUD"));

/**
 * The rates, by the year in which the income year begins. Add the next when it
 * is determined. A rate stands until then, but 2 of 2026-27's 91 cents are for
 * that year alone.
 *
 * - 2023 and 2024: https://softwaredevelopers.ato.gov.au/CentsperKilometreDeductionRateforCarExpenses
 * - 2025 and 2026: https://au.finance.yahoo.com/news/ato-confirms-4550-tax-deduction-change-for-millions-of-aussies-233911391.html,
 *   on determination LI 2026/19
 */
const RATES: HashMap.HashMap<number, Money.Money> = HashMap.make(
  [2023, perKilometre("0.85")],
  [2024, perKilometre("0.88")],
  [2025, perKilometre("0.88")],
  [2026, perKilometre("0.91")],
);

/** The most kilometres of a car in an income year that the rate can be claimed for. */
export const MOST_KILOMETRES = 5000;

/**
 * What a kilometre that was driven on a day is worth, or `None` for an income
 * year whose rate is not known here: before July 2023, or not determined when
 * this was written.
 *
 * @example
 * ```ts
 * import { BigDecimal, Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import * as CarExpenses from "@thomasfosterau/effect-biz/au/CarExpenses";
 *
 * const drive = { on: CalendarDate.CalendarDate.make("2026-07-01"), kilometres: Decimal.make("120") };
 * const owed = Option.map(CarExpenses.rateOn(drive.on), (rate) =>
 *   BigDecimal.format(Money.multiply(rate, drive.kilometres).amount),
 * );
 * console.log(owed); // Some("109.2")
 * ```
 */
export const rateOn = (day: CalendarDate.CalendarDate): Option.Option<Money.Money> =>
  HashMap.get(RATES, CalendarDate.year(CalendarDate.addMonths(day, -6)));
