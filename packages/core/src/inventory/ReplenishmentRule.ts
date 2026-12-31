/**
 * A replenishment rule: when a warehouse is to have more of a variant, and
 * how much.
 *
 * It looks at projected stock: what is there and what is on its way, less
 * what is promised, and less the safety stock. A rule that finds too little
 * opens one signal, and says so once; the signal closes when there is enough.
 *
 * See {@link shortageOf} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as CalendarDate from "../CalendarDate.js";
import * as Product from "../catalogue/Product.js";
import * as Decimal from "../Decimal.js";
import * as Id from "../Id.js";
import * as Quantity from "../Quantity.js";
import * as Rounding from "../Rounding.js";
import * as Tenancy from "../Tenancy.js";
import * as Location from "./Location.js";
import * as StockRecord from "./StockRecord.js";

/** The entity kind of a rule in events, errors and policies. */
export const ENTITY = "ReplenishmentRule";

/** A rule's id. */
export const RuleId = Id.make("ReplenishmentRuleId");

/** A rule's id. */
export type RuleId = typeof RuleId.Type;

/** The id of a signal. */
export const SignalId = Id.make("ReplenishmentSignalId");

/** The id of a signal. */
export type SignalId = typeof SignalId.Type;

/** How more is got: bought, or made. */
export const Route = Schema.Literals(["buy", "make"]);

/** How more is got. */
export type Route = typeof Route.Type;

/** Below `min`, get enough to have `max`. */
export const MinMax = Schema.TaggedStruct("MinMax", {
  /** The least there is to be. */
  min: StockRecord.Amount,
  /** How much there is to be after. */
  max: StockRecord.PositiveAmount,
}).check(
  Schema.makeFilter(
    ({ min, max }: { readonly min: BigDecimal.BigDecimal; readonly max: BigDecimal.BigDecimal }) =>
      BigDecimal.isLessThanOrEqualTo(min, max),
    {
      identifier: "MinMax",
      title: "Min and max",
      description: "A least amount that is no more than the most",
      expected: "a least amount that is no more than the most",
    },
  ),
);

/** Below `min`, get enough to have `max`. */
export type MinMax = typeof MinMax.Type;

/** At `point` or below, get `quantity`, as many times as it takes. */
export const ReorderPoint = Schema.TaggedStruct("ReorderPoint", {
  /** How little is too little. */
  point: StockRecord.Amount,
  /** How much to get at once. */
  quantity: StockRecord.PositiveAmount,
});

/** At `point` or below, get `quantity`. */
export type ReorderPoint = typeof ReorderPoint.Type;

/** When to get more, and how much. */
export const Policy = Schema.Union([MinMax, ReorderPoint]);

/** When to get more, and how much. */
export type Policy = typeof Policy.Type;

/** A day of every year, as `MM-DD`. */
export const YearDay = Schema.String.check(
  Schema.isPattern(
    /^(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|02-(?:0[1-9]|1\d|2\d))$/u,
  ),
);

/** A day of every year. */
export type YearDay = typeof YearDay.Type;

/** A part of the year in which other amounts hold. */
export const Season = Schema.Struct({
  /** Its first day. */
  from: YearDay,
  /** Its last day. One before `from` is in the year after. */
  to: YearDay,
  /** When to get more in it. */
  policy: Policy,
  /** The safety stock in it: the rule's own unless given. */
  safetyStock: Schema.optionalKey(StockRecord.Amount),
});

/** A part of the year in which other amounts hold. */
export type Season = typeof Season.Type;

/** That there was too little, which holds until there is enough. */
export const Signal = Schema.Struct({
  /** Its id. */
  id: SignalId,
  /** How much was needed when it opened. */
  quantity: StockRecord.PositiveAmount,
  /** When it opened. */
  at: Schema.DateTimeUtcFromString,
});

/** That there was too little. */
export type Signal = typeof Signal.Type;

/** A replenishment rule. A warehouse has one for each variant, in the product's base unit. */
export class ReplenishmentRule extends Schema.Class<
  ReplenishmentRule,
  { readonly brand: unique symbol }
>("@effect-biz/inventory/ReplenishmentRule/ReplenishmentRule")({
  /** Its id. */
  id: RuleId,
  /** The company whose stock it is. */
  companyId: Tenancy.CompanyId,
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** What it is to have. */
  variantId: Product.VariantId,
  /** The product's base unit. */
  unit: Quantity.UnitCode,
  /** When to get more, and how much. */
  policy: Policy,
  /** How much is kept back for bad days, and counts as not there. */
  safetyStock: StockRecord.Amount,
  /** When other amounts hold. The first that has the day counts. */
  seasons: Schema.Array(Season),
  /** How more is got. */
  route: Route,
  /** The open signal. */
  signal: Schema.OptionFromNullOr(Signal),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

const Seasons = Schema.Array(Season).check(Schema.isMaxLength(12));

/** A rule to create. */
export const CreateInput = Schema.Struct({
  /** The warehouse. */
  warehouseId: Location.WarehouseId,
  /** What it is to have. */
  variantId: Product.VariantId,
  /** When to get more, and how much, in the product's base unit. */
  policy: Policy,
  /** How much is kept back: none unless given. */
  safetyStock: Schema.optionalKey(StockRecord.Amount),
  /** When other amounts hold. */
  seasons: Schema.optionalKey(Seasons),
  /** How more is got: bought unless given. */
  route: Schema.optionalKey(Route),
});

/** A rule to create. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a rule. */
export const UpdateInput = Schema.Struct({
  /** When to get more, and how much. */
  policy: Schema.optionalKey(Policy),
  /** How much is kept back. */
  safetyStock: Schema.optionalKey(StockRecord.Amount),
  /** When other amounts hold, in place of the seasons there are. */
  seasons: Schema.optionalKey(Seasons),
  /** How more is got. */
  route: Schema.optionalKey(Route),
});

/** What to change of a rule. */
export type UpdateInput = typeof UpdateInput.Type;

/** Which rules of the current company to look at. */
export const EvaluateInput = Schema.Struct({
  /** Only of this warehouse. */
  warehouseId: Schema.optionalKey(Location.WarehouseId),
  /** Only of these variants. */
  variantIds: Schema.optionalKey(
    Schema.NonEmptyArray(Product.VariantId).check(Schema.isMaxLength(StockRecord.maxLines)),
  ),
});

/** Which rules of the current company to look at. */
export type EvaluateInput = typeof EvaluateInput.Type;

const isIn = ({ from, to }: Season, day: string) =>
  from <= to ? from <= day && day <= to : day >= from || day <= to;

const whole = /* @__PURE__ */ new Rounding.RoundingPolicy({ mode: "floor", scale: 0 });

/**
 * How much a warehouse is to get, when so much is projected on a day; `None`
 * when there is enough.
 *
 * @example
 * ```ts
 * import { BigDecimal, Option, Schema } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as ReplenishmentRule from "@thomasfosterau/effect-biz/inventory/ReplenishmentRule";
 *
 * const policy = Schema.decodeSync(ReplenishmentRule.Policy)({
 *   _tag: "MinMax",
 *   min: "10",
 *   max: "50",
 * });
 * const short = ReplenishmentRule.shortageOf(
 *   { policy, safetyStock: BigDecimal.fromStringUnsafe("5"), seasons: [] },
 *   BigDecimal.fromStringUnsafe("12"),
 *   CalendarDate.CalendarDate.make("2026-07-01"),
 * );
 * console.log(Option.map(short, BigDecimal.format)); // Some("43"): seven count, and 50 are to be there
 * ```
 */
export const shortageOf = (
  rule: Pick<ReplenishmentRule, "policy" | "safetyStock" | "seasons">,
  projected: BigDecimal.BigDecimal,
  on: CalendarDate.CalendarDate,
): Option.Option<BigDecimal.BigDecimal> => {
  const day = on.slice(5);
  const season = Array.findFirst(rule.seasons, (each) => isIn(each, day));
  const { policy, safetyStock = rule.safetyStock } = Option.getOrElse(
    season,
    (): Pick<Season, "policy" | "safetyStock"> => rule,
  );
  const there = BigDecimal.subtract(projected, safetyStock);
  return Match.valueTags(policy, {
    MinMax: ({ min, max }) =>
      BigDecimal.isLessThan(there, min)
        ? Option.some(BigDecimal.subtract(max, there))
        : Option.none(),
    ReorderPoint: ({ point, quantity }) =>
      BigDecimal.isGreaterThan(there, point)
        ? Option.none()
        : Option.map(Decimal.divide(BigDecimal.subtract(point, there), quantity, whole), (times) =>
            BigDecimal.multiply(quantity, BigDecimal.sum(times, Decimal.one)),
          ),
  });
};
