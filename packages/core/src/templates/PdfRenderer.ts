/**
 * The port that makes a PDF of a page.
 *
 * See {@link PdfRenderer} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as BizError from "../BizError.js";

/**
 * The port that makes a PDF of an HTML page, such as a browser that prints.
 * It should run none of the page's scripts.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as PdfRenderer from "@thomasfosterau/effect-biz/templates/PdfRenderer";
 *
 * // Stands in for a browser of yours: call it here.
 * export const layer = Layer.succeed(PdfRenderer.PdfRenderer, {
 *   render: (page) => Effect.succeed(new TextEncoder().encode(`%PDF of ${page.length} characters`)),
 * });
 *
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export class PdfRenderer extends Context.Service<
  PdfRenderer,
  {
    /** The PDF of a whole HTML page, on the paper that its style asks for or else the renderer's. */
    readonly render: (
      page: string,
    ) => Effect.Effect<Uint8Array, BizError.BusinessRuleViolation | BizError.Unavailable>;
  }
>()("@effect-biz/templates/PdfRenderer/PdfRenderer") {}

/** For a host that makes no PDFs: each is refused as `templates.no-pdf`. */
export const layerNone: Layer.Layer<PdfRenderer> = Layer.succeed(PdfRenderer, {
  render: () =>
    Effect.fail(
      new BizError.BusinessRuleViolation({
        code: "templates.no-pdf",
        reason: "There is nothing to make a PDF with",
        details: Option.none(),
      }),
    ),
});
