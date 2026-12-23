/**
 * Countries: the ISO 3166-1 alpha-2 code a company, an address or a calendar
 * names, and the codes ISO assigns. See {@link displayName} for an example.
 *
 * @module
 */

import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** An ISO 3166-1 alpha-2 country code: two upper-case letters, such as `"AU"`. */
export const CountryCode = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/)).pipe(
  Schema.brand("CountryCode"),
);

/** An ISO 3166-1 alpha-2 country code. */
export type CountryCode = typeof CountryCode.Type;

/** The 249 codes ISO 3166-1 officially assigns. */
const ASSIGNED: HashSet.HashSet<string> = HashSet.fromIterable(
  (
    "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR " +
    "BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ " +
    "EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW " +
    "GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY " +
    "KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV " +
    "MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY " +
    "QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG " +
    "TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
  ).split(" "),
);

/** Whether ISO 3166-1 officially assigns the code: `"AU"` is, `"ZZ"` and `"XK"` are not. */
export const isAssigned = (code: CountryCode): boolean => HashSet.has(ASSIGNED, code);

/**
 * The country's name in a BCP 47 locale (English by default), or its code
 * when the runtime has no name for it.
 *
 * @example
 * ```ts
 * import * as Country from "@thomasfosterau/effect-biz/Country";
 *
 * const country = Country.CountryCode.make("NZ");
 * console.log(Country.displayName(country)); // "New Zealand"
 * console.log(Country.isAssigned(country)); // true
 * ```
 */
export const displayName = (code: CountryCode, locale = "en"): string =>
  Option.getOrElse(
    Option.fromNullishOr(new Intl.DisplayNames([locale], { type: "region" }).of(code)),
    () => code,
  );
