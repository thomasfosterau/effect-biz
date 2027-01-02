/**
 * The localisation ports together: identifier schemes, address formats,
 * holiday calendars and the labels of documents.
 *
 * Domain modules name no jurisdiction: they ask `./Identifier`, `./Address`,
 * `./HolidayCalendar` and `./Document`'s ports. A locale package exports a
 * {@link Locale}, plain data, and {@link layer} provides all four ports over
 * the locales a host lists. {@link layerDefault} is the ports with no locale:
 * any non-blank identifier, any address in an ISO country, no holidays, and
 * documents in English.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Layer from "effect/Layer";
import * as Address from "./Address.js";
import * as Document from "./Document.js";
import * as HolidayCalendar from "./HolidayCalendar.js";
import * as Identifier from "./Identifier.js";

/** What a locale package contributes, for one country or several. */
export interface Locale {
  /** The identifier schemes it validates. */
  readonly identifierSchemes?: ReadonlyArray<Identifier.Scheme>;
  /** The countries whose addresses it describes. */
  readonly addressFormats?: ReadonlyArray<Address.AddressFormat>;
  /** The countries whose working days it knows. */
  readonly holidayCalendars?: ReadonlyArray<HolidayCalendar.HolidayCalendar>;
  /** What the parts of documents are called in its languages. */
  readonly documentLabels?: ReadonlyArray<Document.Translation>;
}

/** The localisation ports. */
export type Ports =
  | Identifier.IdentifierSchemes
  | Address.AddressFormats
  | HolidayCalendar.HolidayCalendars
  | Document.Labels;

/**
 * The localisation ports over the locales given. Where two describe the same
 * scheme, country or label, the last wins, so a host overrides a locale package by
 * listing its own after it.
 *
 * @example
 * ```ts
 * import { Effect, Result } from "effect";
 * import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
 * import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
 *
 * // What a locale package exports.
 * const examplia: Localisation.Locale = {
 *   identifierSchemes: [
 *     {
 *       scheme: "XX.TAX",
 *       normalise: (value) => value.toUpperCase(),
 *       validate: (value) => /^T\d{4}$/.test(value),
 *     },
 *   ],
 * };
 *
 * const program = Effect.map(Identifier.IdentifierSchemes, ({ parse }) =>
 *   Result.isSuccess(parse(new Identifier.Identifier({ scheme: "XX.TAX", value: "nope" }))),
 * );
 *
 * console.log(Effect.runSync(program.pipe(Effect.provide(Localisation.layer([examplia]))))); // false
 * console.log(Effect.runSync(program.pipe(Effect.provide(Localisation.layerDefault)))); // true
 * ```
 */
export const layer = (locales: ReadonlyArray<Locale>): Layer.Layer<Ports> =>
  Layer.mergeAll(
    Layer.sync(Identifier.IdentifierSchemes, () =>
      Identifier.makeSchemes(Array.flatMap(locales, (locale) => locale.identifierSchemes ?? [])),
    ),
    Layer.sync(Address.AddressFormats, () =>
      Address.makeFormats(Array.flatMap(locales, (locale) => locale.addressFormats ?? [])),
    ),
    Layer.sync(HolidayCalendar.HolidayCalendars, () =>
      HolidayCalendar.makeCalendars(
        Array.flatMap(locales, (locale) => locale.holidayCalendars ?? []),
      ),
    ),
    Layer.sync(Document.Labels, () =>
      Document.makeLabels(Array.flatMap(locales, (locale) => locale.documentLabels ?? [])),
    ),
  );

/** The localisation ports with no locale package: they accept whatever is well formed. */
export const layerDefault: Layer.Layer<Ports> = layer([]);
