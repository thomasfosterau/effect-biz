/**
 * The statements that an employer in Australia must give its employees, which
 * the Fair Work Ombudsman publishes, and the days on which each is due.
 *
 * See {@link due} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as CalendarDate from "../CalendarDate.js";

/** A statement that the Fair Work Ombudsman publishes. */
export interface Statement {
  /** What it is called. */
  readonly title: string;
  /** The page that has it. Give the version that is there on the day, not a copy kept from before. */
  readonly page: string;
  /** The sections of the Fair Work Act 2009 that ask for it. */
  readonly law: string;
}

/** For every new employee. */
export const fairWork: Statement = {
  title: "Fair Work Information Statement",
  page: "https://www.fairwork.gov.au/fwis",
  law: "ss 124-125",
};

/** For casuals, at the start and again later. */
export const casual: Statement = {
  title: "Casual Employment Information Statement",
  page: "https://www.fairwork.gov.au/employment-conditions/information-statements/casual-employment-information-statement",
  law: "ss 125A-125B",
};

/** For who is employed until a day that the contract sets, with each such contract. */
export const fixedTerm: Statement = {
  title: "Fixed Term Contract Information Statement",
  page: "https://www.fairwork.gov.au/employment-conditions/information-statements/fixed-term-contract-information-statement",
  law: "s 333K",
};

/** Who the statements are for. */
export interface Employment {
  /** Their first day. */
  readonly startsOn: CalendarDate.CalendarDate;
  /** Whether they are a casual. */
  readonly isCasual: boolean;
  /** Whether their contract is for a fixed term. */
  readonly isFixedTerm: boolean;
  /** Whether the employer has fewer than 15 employees. */
  readonly isSmallBusiness: boolean;
}

/** A statement, and the day it is due: on it, or as soon after it as can be. */
export interface Due {
  /** What to give. */
  readonly statement: Statement;
  /** When. The first day also allows for before it. */
  readonly on: CalendarDate.CalendarDate;
}

/**
 * The statements that are due to an employee up to a day, in order. A casual
 * gets theirs again after 12 months, and from an employer that is no small
 * business after 6 months and each further 12 months too, which has been so
 * since 26 August 2024.
 *
 * @example
 * ```ts
 * import { Array } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as InformationStatements from "@thomasfosterau/effect-biz/au/InformationStatements";
 *
 * const statements = InformationStatements.due(
 *   {
 *     startsOn: CalendarDate.CalendarDate.make("2026-03-02"),
 *     isCasual: true,
 *     isFixedTerm: false,
 *     isSmallBusiness: false,
 *   },
 *   CalendarDate.CalendarDate.make("2026-12-31"),
 * );
 * console.log(Array.map(statements, ({ on, statement }) => `${on} ${statement.title}`));
 * // [
 * //   "2026-03-02 Fair Work Information Statement",
 * //   "2026-03-02 Casual Employment Information Statement",
 * //   "2026-09-02 Casual Employment Information Statement"
 * // ]
 * ```
 */
export const due = (
  { startsOn, isCasual, isFixedTerm, isSmallBusiness }: Employment,
  until: CalendarDate.CalendarDate,
): ReadonlyArray<Due> => {
  const years = Math.max(1, CalendarDate.year(until) - CalendarDate.year(startsOn));
  const again = isSmallBusiness
    ? [12]
    : [6, ...Array.map(Array.range(1, years), (year) => year * 12)];
  const months = isCasual ? [0, ...again] : [];

  return Array.filter(
    [
      { statement: fairWork, on: startsOn },
      ...(isFixedTerm ? [{ statement: fixedTerm, on: startsOn }] : []),
      ...Array.map(months, (count) => ({
        statement: casual,
        on: CalendarDate.addMonths(startsOn, count),
      })),
    ],
    ({ on }) => on <= until,
  );
};
