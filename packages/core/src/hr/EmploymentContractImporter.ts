/**
 * Brings the contracts that employees are on in from a file.
 *
 * See {@link contracts} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Currency from "../Currency.js";
import * as Decimal from "../Decimal.js";
import * as Importer from "../imports/Importer.js";
import * as Money from "../Money.js";
import * as Employee from "./Employee.js";
import * as EmployeeImporter from "./EmployeeImporter.js";
import * as EmploymentContract from "./EmploymentContract.js";
import * as EmploymentContracts from "./EmploymentContracts.js";

/** What {@link contracts} is known by. */
export const NAME = "hr.employment-contracts";

const { fields: week } = EmploymentContract.Week;
const { fields: started } = EmploymentContract.StartInput;

const Rate = Decimal.Decimal.check(
  Schema.makeFilter((value: BigDecimal.BigDecimal) => !BigDecimal.isNegative(value), {
    identifier: "PayRateCell",
    title: "Pay rate",
    description: "An amount, zero or more",
    expected: "a decimal of zero or more",
  }),
);

const Cells = Schema.Struct({
  employee: Schema.NonEmptyString,
  startsOn: started.startsOn,
  endsOn: started.endsOn,
  employmentType: EmploymentContract.EmploymentType,
  hoursPerWeek: EmploymentContract.Hours,
  ...week,
  payRate: Rate,
  payPer: EmploymentContract.Pay.fields.per,
  currency: Currency.CurrencyCode,
  award: Schema.optionalKey(EmploymentContract.Reference),
  classification: Schema.optionalKey(EmploymentContract.Reference),
  payCalendar: Schema.optionalKey(EmploymentContract.Reference),
  leaveProfile: Schema.optionalKey(EmploymentContract.Reference),
  retirementFund: Schema.optionalKey(EmploymentContract.Reference),
  probationEndsOn: Schema.optionalKey(started.startsOn),
  noticeCount: Schema.optionalKey(
    Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0)),
  ),
  noticeUnit: Schema.optionalKey(EmploymentContract.Notice.fields.unit),
});

type Cells = typeof Cells.Type;

type Has = (field: keyof Cells) => boolean;

/** The hours that a row gives, on the same days every week where it says which. */
const hoursOf = (row: Cells): EmploymentContract.WorkingHours => {
  const days = Record.filter(
    Record.map(week, (_, day) => row[day]),
    (hours) => hours !== undefined,
  );
  return {
    perWeek: row.hoursPerWeek,
    pattern: Record.isEmptyRecord(days)
      ? Option.none()
      : Option.some({ firstWeek: row.startsOn, weeks: [days] }),
  };
};

const awardOf = ({ award, classification }: Cells) =>
  Option.all({
    award: Option.fromUndefinedOr(award),
    classification: Option.fromUndefinedOr(classification),
  });

const noticeOf = ({ noticeCount, noticeUnit }: Cells) =>
  Option.all({
    count: Option.fromUndefinedOr(noticeCount),
    unit: Option.fromUndefinedOr(noticeUnit),
  });

const Row = Cells.check(
  Schema.makeFilter(
    (row) => [
      ...(Schema.is(EmploymentContract.WorkingHours)(hoursOf(row))
        ? []
        : [{ path: ["hoursPerWeek"], issue: "The hours of the days do not come to it" }]),
      ...((row.award === undefined) === (row.classification === undefined)
        ? []
        : [{ path: ["classification"], issue: "An award and a classification go together" }]),
      ...((row.noticeCount === undefined) === (row.noticeUnit === undefined)
        ? []
        : [{ path: ["noticeCount"], issue: "A notice needs a number and a unit" }]),
      ...(row.endsOn === undefined || row.endsOn >= row.startsOn
        ? []
        : [{ path: ["endsOn"], issue: "The last day is before the first" }]),
    ],
    {
      identifier: "ContractCells",
      title: "Contract",
      description: "The terms of a contract, which fit together",
      expected: "terms that fit together",
    },
  ),
);

/** The terms that a row says something of, over those that were there before. */
const termsOf = (row: Cells, before: Option.Option<EmploymentContract.Terms>, has: Has) => {
  const hasDays = Record.some(week, (_, day) => has(day));
  const hours = Option.filter(
    Option.map(before, (terms) => terms.hours),
    ({ perWeek }) => !hasDays && Equal.equals(perWeek, row.hoursPerWeek),
  );
  return {
    employmentType: row.employmentType,
    hours: Option.getOrElse(hours, () => hoursOf(row)),
    pay: {
      per: row.payPer,
      rate: Money.make(row.payRate, row.currency),
      award: has("award") ? awardOf(row) : Option.flatMap(before, ({ pay }) => pay.award),
    },
    ...(has("payCalendar") && { payCalendar: Option.fromUndefinedOr(row.payCalendar) }),
    ...(has("leaveProfile") && { leaveProfile: Option.fromUndefinedOr(row.leaveProfile) }),
    ...(has("retirementFund") && { retirementFund: Option.fromUndefinedOr(row.retirementFund) }),
    ...(has("probationEndsOn") && {
      probationEndsOn: Option.fromUndefinedOr(row.probationEndsOn),
    }),
    ...(has("noticeCount") && { notice: noticeOf(row) }),
  };
};

/**
 * The contracts of the current company's employees. Each is known by the
 * `employee`'s number and the day it took effect, `startsOn`, on which the
 * company must employ them already.
 *
 * - `employmentType`, `hoursPerWeek`, `payRate`, `payPer` (`year` or `hour`)
 *   and `currency` are needed.
 * - `endsOn` is the last day of one for a fixed term.
 * - `monday` to `sunday` are the hours of each day, where every week is alike.
 * - `award` and `classification` go together, as do `noticeCount` and
 *   `noticeUnit` (`day`, `week` or `month`).
 * - `payCalendar`, `leaveProfile`, `retirementFund` and `probationEndsOn` are
 *   as the contract has them.
 *
 * A row that changed puts the terms right from the contract's first day: what
 * a later variation changed stays. It takes `employment-contract:read`,
 * `employment-contract:vary` and, where the file has last days,
 * `employment-contract:end`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as EmploymentContractImporter from "@thomasfosterau/effect-biz/hr/EmploymentContractImporter";
 *
 * // Give it to `Importer.layer`, beside `EmployeeImporter.employees` and what that names.
 * console.log(Effect.isEffect(EmploymentContractImporter.contracts)); // true
 * ```
 */
export const contracts: Effect.Effect<
  Importer.Importer,
  never,
  EmploymentContracts.EmploymentContracts
> = Importer.make({
  name: NAME,
  entity: EmploymentContract.ENTITY,
  id: EmploymentContract.EmploymentContractId,
  scope: "company",
  row: Row,
  key: ["employee", "startsOn"],
  references: Schema.Struct({
    employee: Importer.requiredReference(EmployeeImporter.NAME, Employee.EmployeeId),
  }),
  create: (row, { employee }) =>
    EmploymentContracts.EmploymentContracts.use((service) =>
      service.start({
        employeeId: employee,
        startsOn: row.startsOn,
        ...(row.endsOn !== undefined && { endsOn: row.endsOn }),
        terms: termsOf(row, Option.none(), () => true),
      }),
    ).pipe(Effect.map(({ id }) => id)),
  ownCommits: "updates",
  update: Effect.fnUntraced(function* (id, row, _, columns) {
    const service = yield* EmploymentContracts.EmploymentContracts;
    const contract = yield* service.get(id);
    yield* service.vary(id, {
      effectiveFrom: contract.startsOn,
      changes: termsOf(row, EmploymentContract.termsOn(contract, contract.startsOn), columns.has),
    });
    if (row.endsOn !== undefined) yield* service.end(id, { endsOn: row.endsOn });
    else if (columns.has("endsOn") && Option.isSome(contract.endsOn)) yield* service.reopen(id);
  }),
});
