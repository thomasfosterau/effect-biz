/** Unit: the states' long service leave, against the examples that each publishes. */
import { describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { expect } from "vite-plus/test";
import * as LongServiceLeave from "../../src/au/LongServiceLeave.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as Decimal from "../../src/Decimal.ts";

const day = (date: string) => CalendarDate.CalendarDate.make(date);
const START = day("2010-07-01");

/** Service from the first of July 2010. */
const served = (years: number, months = 0, days = 0): LongServiceLeave.Service => ({
  from: START,
  to: CalendarDate.addDays(CalendarDate.addMonths(START, years * 12 + months), days - 1),
});

const text = (weeks: ReturnType<typeof LongServiceLeave.available>) =>
  Option.getOrElse(Decimal.format(weeks, 4), () => "");

type Left = readonly [
  who: string,
  state: LongServiceLeave.State,
  service: LongServiceLeave.Service,
  leaving: LongServiceLeave.Leaving,
  weeks: string,
];

describe("owedOnLeaving", () => {
  // The guides round a year to 0.8667 weeks, so theirs can differ in the third digit.
  it.each<Left>([
    // https://www.nsw.gov.au/employment/rights-responsibilities/leave/long-service-leave (4.76)
    [
      "Dean, dismissed after 5.5 years",
      "NSW",
      { from: day("2009-11-01"), to: day("2015-04-30") },
      "dismissal",
      "4.7667",
    ],
    [
      "Marina, short of 10 years by half a year unpaid",
      "NSW",
      { from: day("2000-07-31"), to: day("2010-08-21"), daysNotCounted: 182 },
      "resignation",
      "0.0000",
    ],
    ["a dismissal for misconduct before 10 years", "NSW", served(9), "misconduct", "0.0000"],
    ["a dismissal for misconduct after 10 years", "NSW", served(12), "misconduct", "10.4000"],
    // https://worksafe.tas.gov.au/topics/laws-and-compliance/long-service-leave/pro-rata-long-service-leave
    [
      "9 years, resigned for ill health (7.8003)",
      "TAS",
      served(9),
      "necessary-resignation",
      "7.8000",
    ],
    ["9 years, resigned for no such reason", "TAS", served(9), "resignation", "0.0000"],
    [
      "13 years, 6 months and 14 days (11.7336)",
      "TAS",
      served(13, 6, 14),
      "resignation",
      "11.7332",
    ],
    // https://www.business.qld.gov.au/running-business/employing/legal-obligations/long-service-leave/calculating
    ["12 years", "QLD", served(12), "resignation", "10.4000"],
    ["17 years and 3 months", "QLD", served(17, 3), "resignation", "14.9500"],
    [
      "18 years, 3 months, 2 weeks and 2 days (15.8548)",
      "QLD",
      served(18, 3, 16),
      "resignation",
      "15.8547",
    ],
    ["a dismissal for performance before 10 years", "QLD", served(8), "performance", "0.0000"],
    // https://safework.sa.gov.au/workers/wages-and-conditions/long-service-leave/accruing-leave
    ["Aisha, 8.5 years", "SA", served(8, 6), "resignation", "10.4000"],
    [
      "Ajay, 7.5 years, who gave no notice",
      "SA",
      served(7, 6),
      "resignation-without-notice",
      "0.0000",
    ],
    ["13 years, whatever the reason", "SA", served(13), "misconduct", "16.9000"],
    // https://www.wa.gov.au/node/23722
    ["Lee, redundant after 12 years", "WA", served(12), "redundancy", "10.4000"],
    [
      "Anastasia, dismissed for misconduct after 12 years",
      "WA",
      served(12, 1),
      "misconduct",
      "8.6667",
    ],
    ["8 years (6.94, with Liam's 8 weeks taken before)", "WA", served(8), "resignation", "6.9333"],
    // https://nt.gov.au/employ/for-employees-in-nt/long-service-leave
    ["8.5 years, paid for 8", "NT", served(8, 6), "redundancy", "10.4000"],
    ["14.5 years, paid for 14", "NT", served(14, 6), "resignation", "18.2000"],
    ["misconduct after 14.5 years, paid for 10", "NT", served(14, 6), "misconduct", "13.0000"],
    ["misconduct after 17 years, paid for 15", "NT", served(17), "misconduct", "19.5000"],
    // https://www.business.vic.gov.au/hiring-and-managing-staff/long-service-leave-victoria/long-service-leave-act-employment-termination
    ["Jacqui, 7 years and 6 months", "VIC", served(7, 6), "resignation", "6.5000"],
    ["Lissa, 11 years (9.53)", "VIC", served(11), "resignation", "9.5333"],
    ["a day short of 7 years", "VIC", served(7, 0, -1), "redundancy", "0.0000"],
    // https://www.worksafe.act.gov.au/__data/assets/pdf_file/0009/1673964/Long-service-leave-calculation-guidelines.pdf
    ["7 years", "ACT", served(7), "resignation", "6.0667"],
    ["5 years, 6 months and some days, by the month", "ACT", served(5, 6, 20), "death", "4.7667"],
    ["15 years", "ACT", served(15), "resignation", "13.0000"],
  ])("gives %s in %s what the state's guide does", (_, state, service, leaving, weeks) => {
    expect(text(LongServiceLeave.owedOnLeaving(state, service, leaving))).toBe(weeks);
  });
});

describe("available", () => {
  it.each<readonly [LongServiceLeave.State, LongServiceLeave.Service, string]>([
    ["NSW", served(9, 11), "0.0000"],
    ["NSW", served(14, 11), "8.6667"],
    ["NSW", served(20), "17.3333"],
    ["WA", served(15), "13.0000"],
    ["SA", served(13, 6), "16.9000"],
    ["ACT", served(8, 6), "6.9333"],
    ["VIC", served(7, 6), "6.5000"],
    // By five years up to fifteen, and then as it builds up.
    ["QLD", served(14), "8.6667"],
    ["QLD", served(17, 3), "14.9500"],
  ])("in %s lets %o be taken as %s weeks", (state, service, weeks) => {
    expect(text(LongServiceLeave.available(state, service))).toBe(weeks);
  });

  it("finds no service before the first day", () => {
    const none = { from: day("2026-07-02"), to: day("2026-07-01"), daysNotCounted: 5 };

    expect(LongServiceLeave.yearsOf(none)).toBe(0);
    expect(text(LongServiceLeave.available("VIC", none))).toBe("0.0000");
  });
});
