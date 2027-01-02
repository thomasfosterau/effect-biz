/**
 * A value of a dimension: one cost centre, or one project. Each may be part
 * of another, and be used for some days only.
 *
 * A value that a reorganisation ends names the one that takes its place. What
 * was written with the old one keeps it, and {@link currentOf} says what it
 * is now.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as DimensionSet from "../DimensionSet.js";
import * as Dimension from "./Dimension.js";
import * as Internal from "./internal/rules.js";

/** The kind of entity a value is: what errors, events and policies name. */
export const ENTITY = "DimensionValue";

/** What people write a value as, such as `"PER-01"`. */
export const Code = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(50));

/** What people write a value as. */
export type Code = typeof Code.Type;

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

const Day = Schema.OptionFromNullOr(CalendarDate.CalendarDate);

const Other = Schema.OptionFromNullOr(DimensionSet.ValueId);

/** A value of a dimension. */
export class DimensionValue extends Schema.Class<DimensionValue, { readonly brand: unique symbol }>(
  "@effect-biz/dimensions/DimensionValue/DimensionValue",
)({
  /** Its id, which a `DimensionSet` has. */
  id: DimensionSet.ValueId,
  /** The dimension that it is a value of. It never changes. */
  dimensionId: Dimension.DimensionId,
  /** What people write it as. It never changes, and no other value of the dimension has it, whatever its case. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** The value of the same dimension that it is part of. */
  parentId: Other,
  /** The first day that documents may have it. */
  validFrom: Day,
  /** The last day that documents may have it. */
  validTo: Day,
  /** The value of the same dimension that takes its place after its last day. */
  replacedById: Other,
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new value is made of. */
export const CreateInput = Schema.Struct({
  /** The dimension that it is a value of. */
  dimensionId: Dimension.DimensionId,
  /** What people write it as. */
  code: Code,
  /** What people call it. */
  name: Name,
  /** The value that it is part of. */
  parentId: Schema.optionalKey(DimensionSet.ValueId),
  /** The first day that documents may have it. */
  validFrom: Schema.optionalKey(CalendarDate.CalendarDate),
  /** The last day that documents may have it. */
  validTo: Schema.optionalKey(CalendarDate.CalendarDate),
});

/** What a new value is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a value; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What people call it. */
  name: Schema.optionalKey(Name),
  /** The value that it is part of, or `None`. */
  parentId: Schema.optionalKey(Other),
  /** The first day that documents may have it, or `None`. */
  validFrom: Schema.optionalKey(Day),
  /** The last day that documents may have it, or `None`. */
  validTo: Schema.optionalKey(Day),
  /** The value that takes its place, or `None`. One that has it has a last day too. */
  replacedById: Schema.optionalKey(Other),
});

/** What to change of a value. */
export type UpdateInput = typeof UpdateInput.Type;

/**
 * Refuses a last day before the first (`dimensions.dates-reversed`), and a
 * replacement of a value that has no last day
 * (`dimensions.replaced-without-end`).
 */
export const check = (
  value: Pick<DimensionValue, "code" | "validFrom" | "validTo" | "replacedById">,
): Result.Result<void, BizError.BusinessRuleViolation> =>
  Option.isSome(value.replacedById) && Option.isNone(value.validTo)
    ? Result.fail(
        Internal.violation(
          "replaced-without-end",
          `${value.code} has something in its place, so it needs a last day`,
          { code: value.code },
        ),
      )
    : Internal.checkValidity(value);

/** Whether documents of a day may have a value: it is not archived, and is valid on the day. */
export const isUsableOn = (
  value: Pick<DimensionValue, "id" | "validFrom" | "validTo" | "audit">,
  on: CalendarDate.CalendarDate,
): boolean => !Audit.isArchived(value) && Internal.isValidOn(value, on);

/**
 * What a value is on a day: itself up to its last day, and after it what
 * took its place, or in turn that one's place. A report groups old figures
 * with new by it, and changes nothing that was written.
 *
 * It is the value itself when nothing took its place, or when `values` does
 * not have it.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
 * import * as DimensionValue from "@thomasfosterau/effect-biz/dimensions/DimensionValue";
 *
 * const day = (date: string) => CalendarDate.CalendarDate.make(date);
 * const shop = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const retail = DimensionSet.ValueId.make("0190a6e4-1c2d-7abc-8def-000000000002");
 * const values = [
 *   { id: shop, validTo: Option.some(day("2026-06-30")), replacedById: Option.some(retail) },
 *   { id: retail, validTo: Option.none(), replacedById: Option.none() },
 * ];
 *
 * console.log(DimensionValue.currentOf(values, shop, day("2026-06-30")) === shop); // true
 * console.log(DimensionValue.currentOf(values, shop, day("2026-07-01")) === retail); // true
 * ```
 */
export const currentOf = (
  values: ReadonlyArray<Pick<DimensionValue, "id" | "validTo" | "replacedById">>,
  id: DimensionSet.ValueId,
  on: CalendarDate.CalendarDate,
): DimensionSet.ValueId => {
  const byId = HashMap.fromIterable(Array.map(values, (value) => [value.id, value] as const));
  // No longer than all of them in turn, should what it is given go round.
  return Array.reduce(values, id, (current) =>
    HashMap.get(byId, current).pipe(
      Option.filter(({ validTo }) => Option.exists(validTo, (last) => last < on)),
      Option.flatMap(({ replacedById }) => replacedById),
      Option.getOrElse(() => current),
    ),
  );
};
