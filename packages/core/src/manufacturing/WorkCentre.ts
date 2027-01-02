/**
 * The work centre: where a company does the work of making things, such as a
 * saw, an assembly bench or a paint shop. It says how long it works on a day,
 * how well, and what an hour of it costs.
 *
 * See {@link WorkCentre} for an example.
 *
 * @module
 */

import * as BigDecimal from "effect/BigDecimal";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Decimal from "../Decimal.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import * as Percentage from "../Percentage.js";
import * as Tenancy from "../Tenancy.js";

/** The kind of entity a work centre is: what errors, events and policies name. */
export const ENTITY = "WorkCentre";

/** The id of a work centre. */
export const WorkCentreId = Id.make("WorkCentreId");

/** The id of a work centre. */
export type WorkCentreId = typeof WorkCentreId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** What documents name a work centre by: `"SAW-1"`. */
export const Code = Text;

/** What documents name a work centre by. */
export type Code = typeof Code.Type;

/** Some of the hours of a day, to the fraction: `"7.6"`. */
export const DailyHours = Decimal.Decimal.check(
  Schema.makeFilter(
    (hours: BigDecimal.BigDecimal) =>
      BigDecimal.isPositive(hours) && BigDecimal.isLessThanOrEqualTo(hours, Decimal.make("24")),
    {
      identifier: "DailyHours",
      title: "Hours a day",
      description: "More than 0 hours, and no more than 24",
      expected: "more than 0 hours, and no more than 24",
    },
  ),
);

/** How fast the work goes, as a percentage of what routings say: at 80 it takes 1.25 times as long. */
export const Efficiency = Percentage.Percentage.check(
  Schema.makeFilter(({ value }: Percentage.Percentage) => BigDecimal.isPositive(value), {
    identifier: "Efficiency",
    title: "Efficiency",
    description: "A percentage greater than 0",
    expected: "a percentage greater than 0",
  }),
);

/** What an hour of something costs: zero or more. */
export const HourlyCost = Money.Money.check(
  Schema.makeFilter((money: Money.Money) => !Money.isNegative(money), {
    identifier: "HourlyCost",
    title: "Hourly cost",
    description: "An amount of zero or more",
    expected: "an amount of zero or more",
  }),
);

const rates = {
  /** What the people cost. */
  labour: HourlyCost,
  /** What running the machines costs. */
  machine: HourlyCost,
  /** What else the place costs, such as its rent. */
  overhead: HourlyCost,
};

/** What an hour of the work costs, in the company's base currency. */
export const Rates = Schema.Struct(rates);

/** What an hour of the work costs. */
export type Rates = typeof Rates.Type;

const Stations = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }));

/**
 * Where a company does the work of making things.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
 *
 * const isDay = Schema.is(WorkCentre.DailyHours);
 * console.log(isDay(Decimal.make("7.6")), isDay(Decimal.make("25"))); // true false
 * ```
 */
export class WorkCentre extends Schema.Class<WorkCentre, { readonly brand: unique symbol }>(
  "@effect-biz/manufacturing/WorkCentre/WorkCentre",
)({
  /** Its id. */
  id: WorkCentreId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** What documents name it by, which never changes. No two of a company's are alike, whatever their case. */
  code: Code,
  /** What people call it. */
  name: Text,
  /** How long it works on a working day. */
  hoursPerDay: DailyHours,
  /** How many jobs it can do at once, each on a machine or a bench of its own. */
  stations: Stations,
  /** How fast the work goes there, as a percentage of what routings say. */
  efficiency: Efficiency,
  /** The state or province whose holidays it keeps: `"NSW"`. Without one, only those of the whole country. */
  subdivision: Schema.OptionFromNullOr(Text),
  /** What an hour of a job there costs, in the company's base currency. */
  rates: Rates,
  /** Extension fields, by namespace. */
  extensions: Extension.Extensions,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** Some of what an hour of the work costs. */
export const RatesInput = Schema.Struct({
  /** What the people cost. */
  labour: Schema.optionalKey(rates.labour),
  /** What running the machines costs. */
  machine: Schema.optionalKey(rates.machine),
  /** What else the place costs. */
  overhead: Schema.optionalKey(rates.overhead),
});

/** Some of what an hour of the work costs. */
export type RatesInput = typeof RatesInput.Type;

const { fields } = WorkCentre;

/** What a new work centre is made of. */
export const CreateInput = Schema.Struct({
  /** What documents name it by. */
  code: Code,
  /** What people call it. */
  name: fields.name,
  /** How long it works on a working day. */
  hoursPerDay: DailyHours,
  /** How many jobs it can do at once: 1 unless given. */
  stations: Schema.optionalKey(Stations),
  /** How fast the work goes there: 100% of what routings say, unless given. */
  efficiency: Schema.optionalKey(Efficiency),
  /** The state or province whose holidays it keeps. */
  subdivision: Schema.optionalKey(Text),
  /** What an hour of a job there costs: nothing for what is not given. */
  rates: Schema.optionalKey(RatesInput),
  /** Extension fields, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What a new work centre is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a work centre; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(fields.name),
  /** How long it works on a working day. */
  hoursPerDay: Schema.optionalKey(DailyHours),
  /** How many jobs it can do at once. */
  stations: Schema.optionalKey(Stations),
  /** How fast the work goes there. */
  efficiency: Schema.optionalKey(Efficiency),
  /** The state or province whose holidays it keeps, or `None`. */
  subdivision: Schema.optionalKey(fields.subdivision),
  /** What an hour of a job there costs; a rate left out stays. */
  rates: Schema.optionalKey(RatesInput),
  /** Extension fields to set, by namespace. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What to change of a work centre. */
export type UpdateInput = typeof UpdateInput.Type;
