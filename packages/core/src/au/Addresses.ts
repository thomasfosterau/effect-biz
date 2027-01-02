/**
 * Australian addresses: the states and territories, which postcodes each has,
 * and the address as Australia Post asks for it.
 *
 * See {@link format} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Address from "../Address.js";
import * as Country from "../Country.js";

/** The states and territories that an address is written with. */
export const subdivisions: ReadonlyArray<Address.Subdivision> = [
  { code: "ACT", name: "Australian Capital Territory" },
  { code: "NSW", name: "New South Wales" },
  { code: "NT", name: "Northern Territory" },
  { code: "QLD", name: "Queensland" },
  { code: "SA", name: "South Australia" },
  { code: "TAS", name: "Tasmania" },
  { code: "VIC", name: "Victoria" },
  { code: "WA", name: "Western Australia" },
];

/**
 * The postcodes of each: its ranges, for streets and for boxes, then those of
 * another's range that cross the border. The external territories have codes in
 * these ranges: Norfolk Island 2899 in NSW, Christmas Island 6798 and the Cocos
 * Islands 6799 in WA, and the Antarctic bases 7151 in TAS. Jervis Bay is written
 * as ACT 2540.
 *
 * Ranges: https://en.wikipedia.org/wiki/Postcodes_in_Australia. Borders: the
 * same, and https://github.com/matthewproctor/australianpostcodes (24 December 2026).
 */
const POSTCODES: HashMap.HashMap<string, string> = HashMap.make(
  ["ACT", "0200-0299 2600-2618 2900-2920 2540 2620"],
  [
    "NSW",
    "1000-2599 2619-2899 2921-2999 2611 2618 3500 3585 3586 3644 3691 3707 4375 4377 4380 4383 4385",
  ],
  ["NT", "0800-0999 4825"],
  ["QLD", "4000-4999 9000-9999 2406"],
  ["SA", "5000-5999 0872"],
  ["TAS", "7000-7999"],
  ["VIC", "3000-3999 8000-8999"],
  ["WA", "6000-6999 0872"],
);

/** Whether a postcode is in a range, `"2600-2618"`, or is the only one of it. */
const isIn =
  (postcode: string) =>
  (range: string): boolean =>
    postcode >= range.slice(0, 4) && postcode <= range.slice(-4);

const isPostcode = (postcode: string, subdivision: Option.Option<string>): boolean =>
  /^\d{4}$/.test(postcode) &&
  Option.match(
    Option.flatMap(subdivision, (code) => HashMap.get(POSTCODES, code)),
    {
      // The address is refused for its state, not for its postcode as well.
      onNone: () => true,
      onSome: (ranges) => Array.some(ranges.split(" "), isIn(postcode)),
    },
  );

/**
 * The address format: every address has a locality, a state or territory and a
 * postcode, and the postcode is one of the state's. Printed, the last line is
 * in upper case. It checks neither that the postcode is in use nor that it is
 * the locality's.
 *
 * @example
 * ```ts
 * import { Option, Result } from "effect";
 * import * as Address from "@thomasfosterau/effect-biz/Address";
 * import * as Addresses from "@thomasfosterau/effect-biz/au/Addresses";
 *
 * const { print, validate } = Address.makeFormats([Addresses.format]);
 * const { country } = Addresses.format;
 *
 * const address = new Address.Address({
 *   lines: ["1 Example St"],
 *   locality: Option.some("Fitzroy"),
 *   subdivision: Option.some("VIC"),
 *   postcode: Option.some("3065"),
 *   country,
 * });
 * const moved = new Address.Address({ ...address, subdivision: Option.some("TAS") });
 *
 * console.log(print(address, { from: country })); // ["1 Example St", "FITZROY VIC 3065"]
 * console.log(Result.isSuccess(validate(address)), Result.isSuccess(validate(moved))); // true false
 * ```
 */
export const format: Address.AddressFormat = {
  country: Country.CountryCode.make("AU"),
  required: ["locality", "subdivision", "postcode"],
  subdivisions,
  postcode: isPostcode,
  print: ({ lines, locality, subdivision, postcode }) => [
    ...lines,
    Array.getSomes([locality, subdivision, postcode]).join(" ").toUpperCase(),
  ],
};
