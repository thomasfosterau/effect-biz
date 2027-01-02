/**
 * Australia as a locale: what this directory has for core's localisation ports,
 * together.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Layer from "effect/Layer";
import * as Localisation from "../Localisation.js";
import * as Addresses from "./Addresses.js";
import * as Holidays from "./Holidays.js";
import * as Identifiers from "./Identifiers.js";

/** Australia's rules, to list beside other countries' in `Localisation.layer`. */
export const locale: Localisation.Locale = {
  identifierSchemes: Identifiers.schemes,
  addressFormats: [Addresses.format],
  holidayCalendars: [Holidays.calendar],
};

/**
 * The localisation ports for a host that knows only Australia. Other countries
 * keep the permissive rules of `Localisation.layerDefault`.
 *
 * @example
 * ```ts
 * import { Effect, Result } from "effect";
 * import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
 * import * as Australia from "@thomasfosterau/effect-biz/au/Australia";
 *
 * const program = Effect.map(Identifier.IdentifierSchemes, ({ parse }) =>
 *   parse(new Identifier.Identifier({ scheme: "AU.ACN", value: "004 085 616" })),
 * );
 *
 * const parsed = Effect.runSync(program.pipe(Effect.provide(Australia.layer)));
 * console.log(Result.getOrThrow(parsed).value); // "004085616"
 * ```
 */
export const layer: Layer.Layer<Localisation.Ports> = Localisation.layer([locale]);
