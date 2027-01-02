/**
 * What works out the dimensions of a document's lines, for whatever raises
 * one: orders, invoices, bills and the rest.
 *
 * {@link layer} does it with `./Resolution`, from what the tenant and the
 * company keep.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as BizError from "../BizError.js";
import type { CallContext } from "../internal/crud.js";
import { everyPage, validated } from "../internal/service.js";
import type * as Tenancy from "../Tenancy.js";
import * as DimensionDefaults from "./DimensionDefaults.js";
import * as Dimensions from "./Dimensions.js";
import * as DimensionSettings from "./DimensionSettings.js";
import * as DimensionValues from "./DimensionValues.js";
import * as Resolution from "./Resolution.js";
import * as Settings from "./Settings.js";

/** What works out the dimensions of a document's lines. */
export interface Service {
  /**
   * The dimensions of each line of a document of the current company, where
   * each came from, and what is wrong with them. It fails for nothing that is
   * wrong, so that a draft can show it: use `Resolution.accept` before the
   * document is posted.
   */
  readonly resolve: (
    request: Resolution.Request,
  ) => Effect.Effect<
    Resolution.Resolution,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link LineDimensions} service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class LineDimensions extends Context.Service<LineDimensions, Service>()(
  "@effect-biz/dimensions/LineDimensions/LineDimensions",
) {}

/**
 * Works dimensions out by the company's settings and the defaults of what the
 * lines are about. The caller has to be allowed to list the dimensions and
 * their values, and to read the settings and the defaults.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
 * import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
 * import * as LineDimensions from "@thomasfosterau/effect-biz/dimensions/LineDimensions";
 * import * as Resolution from "@thomasfosterau/effect-biz/dimensions/Resolution";
 *
 * // The dimensions of an order's only line, refused when something is wrong.
 * export const dimensionsOf = (productId: string) =>
 *   LineDimensions.LineDimensions.use((lines) =>
 *     lines.resolve({
 *       documentType: NumberSequence.DocumentType.make("sales.order"),
 *       on: CalendarDate.CalendarDate.make("2026-06-30"),
 *       lines: [
 *         { id: "1", sources: { product: [{ entityKind: "Product", entityId: productId }] } },
 *       ],
 *     }),
 *   ).pipe(Effect.flatMap((resolution) => Effect.fromResult(Resolution.accept(resolution))));
 *
 * console.log(Effect.isEffect(dimensionsOf("0190a6e4-1c2d-7abc-8def-0123456789ab"))); // true
 * ```
 */
export const layer: Layer.Layer<
  LineDimensions,
  never,
  | Dimensions.Dimensions
  | DimensionValues.DimensionValues
  | DimensionSettings.DimensionSettings
  | DimensionDefaults.DimensionDefaults
> = Layer.effect(
  LineDimensions,
  Effect.gen(function* () {
    const allDimensions = yield* Dimensions.Dimensions;
    const allValues = yield* DimensionValues.DimensionValues;
    const allSettings = yield* DimensionSettings.DimensionSettings;
    const allDefaults = yield* DimensionDefaults.DimensionDefaults;

    return {
      resolve: Effect.fn("LineDimensions.resolve")(function* (raw) {
        const request = yield* validated(Resolution.Request, raw);
        const dimensions = yield* everyPage((page) =>
          allDimensions.find({ archived: "include" }, page),
        );
        const settings = Option.getOrElse(yield* allSettings.get, () => Settings.unset);
        const defaults = yield* allDefaults.of(Resolution.recordsIn(request));
        const values = yield* allValues.related(
          Resolution.valuesIn(request, { defaults, settings }),
        );

        return Resolution.resolve(request, { dimensions, values, defaults, settings });
      }),
    };
  }),
);
