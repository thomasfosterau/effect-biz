/**
 * Postal addresses, and the port that validates and prints them per country.
 *
 * An {@link Address} needs only a country and one line. What else a country
 * requires, and how it lays an address out, is a locale package's to say, as
 * an {@link AddressFormat}; {@link AddressFormats} is the registry a service
 * validates and prints addresses through. `./Localisation` builds its layer.
 *
 * See {@link AddressFormats} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as BizError from "./BizError.js";
import * as Country from "./Country.js";
import * as PersonalData from "./PersonalData.js";

/** A line of text that is not blank and has no space around it. */
const Line = Schema.Trimmed.check(Schema.isNonEmpty());

const OptionalLine = Schema.OptionFromNullOr(Line).pipe(PersonalData.annotate("contact"));

/** A postal address. Personal data, all but its country. */
export class Address extends Schema.Class<Address, { readonly brand: unique symbol }>(
  "@effect-biz/Address/Address",
)({
  /** The street or box lines, as written above the locality. */
  lines: Schema.NonEmptyArray(Line).pipe(PersonalData.annotate("contact")),
  /** The suburb, town or city. */
  locality: OptionalLine,
  /** The state or province's ISO 3166-2 code without its country: `"NSW"`. */
  subdivision: OptionalLine,
  /** The postcode. */
  postcode: OptionalLine,
  /** The country. */
  country: Country.CountryCode,
}) {}

/** The parts of an address a country may require. */
export type Part = "locality" | "subdivision" | "postcode";

/** A state or province of a country. */
export interface Subdivision {
  /** Its ISO 3166-2 code without the country: `"NSW"`. */
  readonly code: string;
  /** Its name: `"New South Wales"`. */
  readonly name: string;
}

/** What a locale package says of one country's addresses. */
export interface AddressFormat {
  /** The country. */
  readonly country: Country.CountryCode;
  /** The parts every address must have; none by default. */
  readonly required?: ReadonlyArray<Part>;
  /** Every state or province, which an address's must be one of; any by default. */
  readonly subdivisions?: ReadonlyArray<Subdivision>;
  /**
   * Whether a postcode is one of the country's, or of the subdivision that the
   * address names; anything by default.
   */
  readonly postcode?: (postcode: string, subdivision: Option.Option<string>) => boolean;
  /**
   * The lines of the address as printed within the country, without the
   * country's name. By default, the lines and then the locality, subdivision
   * and postcode on one line.
   */
  readonly print?: (address: Address) => ReadonlyArray<string>;
}

/**
 * The registry of address formats a service validates and prints through.
 *
 * @example
 * ```ts
 * import { Option, Result } from "effect";
 * import * as Address from "@thomasfosterau/effect-biz/Address";
 * import * as Country from "@thomasfosterau/effect-biz/Country";
 *
 * const AU = Country.CountryCode.make("AU");
 * const formats = Address.makeFormats([
 *   { country: AU, required: ["postcode"], postcode: (value) => /^\d{4}$/.test(value) },
 * ]);
 *
 * const address = new Address.Address({
 *   lines: ["1 Example St"],
 *   locality: Option.some("Sydney"),
 *   subdivision: Option.some("NSW"),
 *   postcode: Option.some("2000"),
 *   country: AU,
 * });
 * console.log(Result.isSuccess(formats.validate(address))); // true
 * console.log(formats.print(address)); // ["1 Example St", "Sydney NSW 2000", "AUSTRALIA"]
 * console.log(formats.print(address, { from: AU })); // ["1 Example St", "Sydney NSW 2000"]
 * ```
 */
export class AddressFormats extends Context.Service<
  AddressFormats,
  {
    /** What is known of a country's addresses: its subdivisions, for a form to offer. */
    readonly formatOf: (country: Country.CountryCode) => Option.Option<AddressFormat>;
    /**
     * The address itself when its country is one ISO assigns and it meets
     * that country's format, or a `ValidationError` naming each part that
     * does not, never its text.
     */
    readonly validate: (address: Address) => Result.Result<Address, BizError.ValidationError>;
    /**
     * The address's printed lines. The last is the country's name in English
     * upper case, unless the address is posted from that country.
     */
    readonly print: (
      address: Address,
      options?: { readonly from?: Country.CountryCode },
    ) => ReadonlyArray<string>;
  }
>()("@effect-biz/Address/AddressFormats") {}

/** The default layout: the lines, then the locality, subdivision and postcode on one. */
const printPlain = (address: Address): ReadonlyArray<string> =>
  Array.filter(
    [
      ...address.lines,
      Array.getSomes([address.locality, address.subdivision, address.postcode]).join(" "),
    ],
    String.isNonEmpty,
  );

const issue = (part: string, message: string): BizError.Issue =>
  new BizError.Issue({ path: [part], message });

/** Every way an address breaks its country's format. */
const problemsOf = (address: Address, format: AddressFormat): ReadonlyArray<BizError.Issue> => [
  ...Array.map(
    Array.filter(format.required ?? [], (part) => Option.isNone(address[part])),
    (part) => issue(part, `Required in ${format.country}`),
  ),
  ...Option.match(address.subdivision, {
    onNone: () => [],
    onSome: (code) =>
      format.subdivisions === undefined ||
      Array.some(format.subdivisions, (subdivision) => subdivision.code === code)
        ? []
        : [issue("subdivision", `Not a subdivision of ${format.country}`)],
  }),
  ...Option.match(address.postcode, {
    onNone: () => [],
    onSome: (postcode) =>
      format.postcode === undefined || format.postcode(postcode, address.subdivision)
        ? []
        : [issue("postcode", `Not a postcode of ${format.country}`)],
  }),
];

/** A registry of the formats given; of two for one country, the last wins. */
export const makeFormats = (formats: ReadonlyArray<AddressFormat>): AddressFormats["Service"] => {
  const known = HashMap.fromIterable(
    Array.map(formats, (format): readonly [Country.CountryCode, AddressFormat] => [
      format.country,
      format,
    ]),
  );
  const formatOf = (country: Country.CountryCode) => HashMap.get(known, country);
  return AddressFormats.of({
    formatOf,
    validate: (address) => {
      const issues = Country.isAssigned(address.country)
        ? Option.match(formatOf(address.country), {
            onNone: () => [],
            onSome: (format) => problemsOf(address, format),
          })
        : [issue("country", "Not an ISO 3166-1 country")];
      return Array.isReadonlyArrayNonEmpty(issues)
        ? Result.fail(new BizError.ValidationError({ issues }))
        : Result.succeed(address);
    },
    print: (address, options) => {
      const layout = Option.flatMapNullishOr(formatOf(address.country), ({ print }) => print);
      const lines = Option.getOrElse(layout, () => printPlain)(address);
      return options?.from === address.country
        ? lines
        : Array.append(lines, Country.displayName(address.country).toUpperCase());
    },
  });
};
