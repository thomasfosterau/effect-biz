/**
 * What a pipeline's opportunities add up to: the forecast of those open, and
 * how those before them went.
 *
 * Amounts are exact and never rounded, and never converted: there is a line
 * for each currency. `./Opportunities` reads both for a host.
 *
 * See {@link forecastOf} for an example.
 *
 * @module
 */

import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Num from "effect/Number";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Opportunity from "./Opportunity.js";
import * as Pipeline from "./Pipeline.js";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const lineFields = {
  /** How many opportunities. */
  count: Count,
  /** What they are worth if all are won. */
  total: Money.Money,
  /** What they are worth, each by how likely it is. */
  weighted: Money.Money,
};

/** What some opportunities in one currency add up to. */
export const Line = Schema.Struct(lineFields);

/** What some opportunities in one currency add up to. */
export type Line = typeof Line.Type;

/** What a pipeline's open opportunities add up to. */
export class Forecast extends Schema.Class<Forecast, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Forecast/Forecast",
)({
  /** All of them, a line for each currency. */
  totals: Schema.Array(Line),
  /** Those in each stage, in the pipeline's order, then by currency. */
  stages: Schema.Array(Schema.Struct({ stageId: Pipeline.StageId, ...lineFields })),
  /** Those of each owner, then by currency; `None` for those nobody works. */
  owners: Schema.Array(
    Schema.Struct({ owner: Schema.OptionFromNullOr(Party.Account), ...lineFields }),
  ),
  /** How many are in no line because nobody has said what they are worth. */
  unvalued: Count,
}) {}

/** Which opportunities to forecast. */
export const ForecastInput = Schema.Struct({
  /** The pipeline. */
  pipelineId: Pipeline.PipelineId,
  /** Only those these staff accounts work: a person's, or a team's. */
  owners: Schema.optionalKey(Schema.Array(Party.Account)),
  /** Only those expected to close on or after this day. */
  from: Schema.optionalKey(CalendarDate.CalendarDate),
  /** Only those expected to close on or before this day. */
  to: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** Which opportunities to forecast. */
export type ForecastInput = typeof ForecastInput.Type;

const AverageTime = Schema.OptionFromNullOr(Schema.DurationFromMillis);

/** How a pipeline's opportunities have gone. */
export class Metrics extends Schema.Class<Metrics, { readonly brand: unique symbol }>(
  "@effect-biz-crm/Forecast/Metrics",
)({
  /** How many there are. */
  opened: Count,
  /** How many are still open. */
  open: Count,
  /** How many were won. */
  won: Count,
  /** How many were lost. */
  lost: Count,
  /** What those won were worth, for each currency. */
  wonValue: Schema.Array(Money.Money),
  /** How long those won took, from opened to won, on average. */
  averageTimeToWin: AverageTime,
  /** How each stage went, in the pipeline's order. */
  stages: Schema.Array(
    Schema.Struct({
      stageId: Pipeline.StageId,
      /** How many were ever in it. */
      entered: Count,
      /** How many of those went on to a later stage, or were won. */
      advanced: Count,
      /** How many were lost while in it. */
      lost: Count,
      /** How long one stayed in it, on average, over the stays that have ended. */
      averageTime: AverageTime,
    }),
  ),
}) {}

/** Which opportunities to measure: those of a pipeline opened within a period. */
export const MetricsInput = Schema.Struct({
  /** The pipeline. */
  pipelineId: Pipeline.PipelineId,
  /** Only those these staff accounts work. */
  owners: Schema.optionalKey(Schema.Array(Party.Account)),
  /** Only those opened at or after this time. */
  from: Schema.optionalKey(Schema.DateTimeUtcFromString),
  /** Only those opened before this time. */
  to: Schema.optionalKey(Schema.DateTimeUtcFromString),
});

/** Which opportunities to measure. */
export type MetricsInput = typeof MetricsInput.Type;

/** A line for each currency of some amounts, in order of currency. */
const linesOf = (
  given: ReadonlyArray<{ readonly value: Money.Money; readonly weighted: Money.Money }>,
): ReadonlyArray<Line> =>
  Arr.map(
    Arr.sortWith(
      R.values(Arr.groupBy(given, ({ value }) => value.currency)),
      ([{ value }]) => value.currency,
      O.String,
    ),
    (group) => {
      const [{ value }] = group;
      const add = (amounts: ReadonlyArray<Money.Money>) =>
        Money.make(BigDecimal.sumAll(Arr.map(amounts, ({ amount }) => amount)), value.currency);
      return {
        count: group.length,
        total: add(Arr.map(group, (each) => each.value)),
        weighted: add(Arr.map(group, (each) => each.weighted)),
      };
    },
  );

const ownerKey = ({ owner }: Pick<Opportunity.Opportunity, "owner">): string =>
  Option.match(owner, { onNone: () => "", onSome: ({ type, id }) => `${type}:${id}` });

/**
 * What a pipeline's open opportunities add up to. Any that are closed are
 * left out.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
 * import * as Forecast from "@thomasfosterau/effect-biz-crm/Forecast";
 * import * as Pipeline from "@thomasfosterau/effect-biz-crm/Pipeline";
 *
 * const stage = new Pipeline.Stage({
 *   id: Pipeline.StageId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   name: "Proposal",
 *   probability: new Percentage.Percentage({ value: Decimal.make("60") }),
 *   requiredFields: [],
 *   rotsAfterDays: Option.none(),
 *   isRetired: false,
 * });
 * const { totals, unvalued } = Forecast.forecastOf({ stages: [stage] }, []);
 * console.log(totals, unvalued); // [] 0
 * ```
 */
export const forecastOf = (
  pipeline: Pick<Pipeline.Pipeline, "stages">,
  opportunities: ReadonlyArray<Opportunity.Opportunity>,
): Forecast => {
  const open = Arr.filter(opportunities, ({ status }) => status === "open");
  const valued = Arr.flatMap(open, (opportunity) =>
    Option.toArray(
      Option.all({
        value: opportunity.value,
        stage: Pipeline.stageOf(pipeline, opportunity.stageId),
      }).pipe(
        Option.map(({ value, stage }) => ({
          opportunity,
          value,
          weighted: Money.multiply(
            value,
            Percentage.toFactor(Opportunity.probabilityOf(opportunity, stage)),
          ),
        })),
      ),
    ),
  );
  const byOwner = Arr.sortWith(
    R.toEntries(Arr.groupBy(valued, ({ opportunity }) => ownerKey(opportunity))),
    ([key]) => key,
    O.String,
  );
  return new Forecast({
    totals: linesOf(valued),
    stages: Arr.flatMap(pipeline.stages, ({ id: stageId }) =>
      Arr.map(
        linesOf(Arr.filter(valued, ({ opportunity }) => opportunity.stageId === stageId)),
        (line) => ({ stageId, ...line }),
      ),
    ),
    owners: Arr.flatMap(byOwner, ([, group]) =>
      Arr.map(linesOf(group), (line) => ({ owner: group[0].opportunity.owner, ...line })),
    ),
    unvalued: Arr.filter(open, ({ value }) => Option.isNone(value)).length,
  });
};

const average = (times: ReadonlyArray<number>): Option.Option<Duration.Duration> =>
  Arr.isReadonlyArrayNonEmpty(times)
    ? Option.some(Duration.millis(Math.round(Num.sumAll(times) / times.length)))
    : Option.none();

const between = (from: DateTime.Utc, to: DateTime.Utc): number =>
  DateTime.toEpochMillis(to) - DateTime.toEpochMillis(from);

/** How long each of an opportunity's stays in a stage was, but for one that has not ended. */
const staysIn = (
  { history, closing }: Opportunity.Opportunity,
  stageId: Pipeline.StageId,
): ReadonlyArray<number> => {
  const ends = Arr.append(
    Arr.map(Arr.drop(history, 1), ({ at }) => Option.some(at)),
    Option.map(closing, ({ at }) => at),
  );
  return Arr.flatMap(Arr.zip(history, ends), ([entry, end]) =>
    entry.stageId === stageId ? Option.toArray(Option.map(end, (at) => between(entry.at, at))) : [],
  );
};

/** How a pipeline's opportunities have gone, from their histories. */
export const metricsOf = (
  { stages }: Pick<Pipeline.Pipeline, "stages">,
  opportunities: ReadonlyArray<Opportunity.Opportunity>,
): Metrics => {
  const having = (status: Opportunity.Status) =>
    Arr.filter(opportunities, (each) => each.status === status);
  const won = having("won");
  const lost = having("lost");
  const positionOf = (id: Pipeline.StageId) => Arr.findFirstIndex(stages, (each) => each.id === id);
  /** Whether an opportunity went further than a stage it was in. */
  const isPast = (position: number) => (opportunity: Opportunity.Opportunity) =>
    opportunity.status === "won" ||
    Arr.some(opportunity.history, ({ stageId }) =>
      Option.exists(positionOf(stageId), (each) => each > position),
    );
  return new Metrics({
    opened: opportunities.length,
    open: having("open").length,
    won: won.length,
    lost: lost.length,
    wonValue: Arr.map(
      linesOf(
        Arr.flatMap(won, ({ value }) =>
          Option.toArray(Option.map(value, (each) => ({ value: each, weighted: each }))),
        ),
      ),
      ({ total }) => total,
    ),
    averageTimeToWin: average(
      Arr.flatMap(won, ({ openedAt, closing }) =>
        Option.toArray(Option.map(closing, ({ at }) => between(openedAt, at))),
      ),
    ),
    stages: Arr.map(stages, ({ id: stageId }, position) => {
      const entered = Arr.filter(opportunities, ({ history }) =>
        Arr.some(history, (each) => each.stageId === stageId),
      );
      return {
        stageId,
        entered: entered.length,
        advanced: Arr.filter(entered, isPast(position)).length,
        lost: Arr.filter(lost, (each) => each.stageId === stageId).length,
        averageTime: average(Arr.flatMap(entered, (each) => staysIn(each, stageId))),
      };
    }),
  });
};
