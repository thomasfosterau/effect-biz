/**
 * Settles the dimensions of the documents of sales, purchasing, invoicing and
 * bills as they are committed to, by the rules of `Dimensions`.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import * as LineDimensions from "@thomasfosterau/effect-biz/dimensions/LineDimensions";
import * as Resolution from "@thomasfosterau/effect-biz/dimensions/Resolution";
import * as DocumentDimensions from "@thomasfosterau/effect-biz/DocumentDimensions";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { asSystem } from "../internal/asSystem.js";
import type { LookUp } from "../LookUp.js";

/** What it asks of `dimensions`. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "dimensions.settle-documents",
  actions: [
    Dimensions.actions.action("list"),
    DimensionValues.actions.action("list"),
    DimensionSettings.actions.action("read"),
    DimensionDefaults.actions.action("read"),
  ],
};

/**
 * Fills in what a company's rules give each line that does not say itself,
 * and refuses a document with something wrong in the dimensions of a line, as
 * `Resolution.accept` does. A line that was settled before is left as it is.
 *
 * Provide it beneath the modules whose documents it is for. Whoever confirms
 * an order needs no permission to read dimensions: it asks as `lookUp`'s
 * system principal.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as LineDimensions from "@thomasfosterau/effect-biz/dimensions/LineDimensions";
 * import * as Dimensions from "@thomasfosterau/effect-biz-orm/dimensions/Dimensions";
 * import * as DocumentLink from "@thomasfosterau/effect-biz-orm/dimensions/DocumentLink";
 * import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";
 *
 * export const sales = Sales.layer.pipe(
 *   Layer.provide(DocumentLink.layer),
 *   Layer.provideMerge(LineDimensions.layer),
 *   Layer.provideMerge(Dimensions.layer),
 * );
 *
 * console.log(DocumentLink.lookUp.name); // "dimensions.settle-documents"
 * ```
 */
export const layer: Layer.Layer<never, never, LineDimensions.LineDimensions> = Layer.effect(
  DocumentDimensions.DocumentDimensions,
  Effect.map(LineDimensions.LineDimensions, (lineDimensions) => ({
    settle: Effect.fn("DocumentLink.settle")(function* ({
      companyId,
      lines,
      ...document
    }: DocumentDimensions.Request) {
      const resolution = yield* lineDimensions
        .resolve({
          ...document,
          lines: Array.map(lines, ({ id, dimensions, sources = {} }) => ({
            id,
            dimensions,
            sources,
          })),
        })
        .pipe(
          Tenancy.withCompany(companyId),
          asSystem(lookUp.name, "LineDimensions"),
          // A document's own limits are within those of a request.
          Effect.catchTag("ValidationError", Effect.die),
        );
      const isSettled = (lineId: string) =>
        Array.some(lines, (line) => line.id === lineId && line.isSettled === true);
      const accepted = yield* Effect.fromResult(
        Resolution.accept({
          lines: resolution.lines,
          problems: Array.filter(resolution.problems, ({ lineId }) => !isSettled(lineId)),
        }),
      );

      return Array.zipWith(lines, accepted, (line, settled) =>
        line.isSettled === true ? line.dimensions : settled.dimensions,
      );
    }),
  })),
);
