/**
 * Who a document was for, as they were when it was raised.
 *
 * A quote, order or shipment keeps the {@link PartySnapshot} that
 * `Parties.snapshot` takes, so that a later change to the party does not
 * redirect a shipment. It is a value of its own: nothing updates it.
 *
 * See {@link addressTypesFor} for an example.
 *
 * @module
 */

import * as Address from "@thomasfosterau/effect-biz/Address";
import type * as Country from "@thomasfosterau/effect-biz/Country";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Party from "./Party.js";

/** What a document needs of the party: where to bill, where to ship, or where to send remittance advice. */
export type Purpose = "billing" | "shipping" | "remittance";

/** What `Parties.snapshot` takes. */
export interface Options {
  /** What the document needs of the party. */
  readonly purpose: Purpose;
  /** The company raising the document: an address its profile of the party names is used. */
  readonly companyId?: Tenancy.CompanyId;
  /** The country it is posted from, which leaves that country's name off the printed address. */
  readonly from?: Country.CountryCode;
}

const Name = Schema.NonEmptyString.pipe(PersonalData.annotate("identity"));

const Contact = Schema.OptionFromNullOr(Schema.NonEmptyString).pipe(
  PersonalData.annotate("contact"),
);

/** Who a document was for. Personal data, as the party is. */
export class PartySnapshot extends Schema.Class<PartySnapshot, { readonly brand: unique symbol }>(
  "@effect-biz-party/PartySnapshot/PartySnapshot",
)({
  /** The party. */
  partyId: Party.PartyId,
  /** Its display name. */
  displayName: Name,
  /** Its legal name, or a person's full name. */
  legalName: Name,
  /** The address for the document's purpose, when the party has one. */
  address: Schema.OptionFromNullOr(Address.Address),
  /** That address's lines as printed; empty without one. */
  addressLines: Schema.Array(Schema.String.pipe(PersonalData.annotate("contact"))),
  /** Its identifiers. */
  identifiers: Schema.Array(Identifier.Identifier),
  /** The email address for the document's purpose, when it has one. */
  email: Contact,
  /** The phone number for the document's purpose, when it has one. */
  phone: Contact,
  /** When it was taken. */
  capturedAt: Schema.DateTimeUtcFromString,
}) {}

/**
 * The types of address that serve a purpose, best first. Shipping has no
 * substitute: goods go to an address given for them or to none.
 *
 * @example
 * ```ts
 * import * as PartySnapshot from "@thomasfosterau/effect-biz-party/PartySnapshot";
 *
 * console.log(PartySnapshot.addressTypesFor("billing")); // ["billing", "postal", "registered"]
 * console.log(PartySnapshot.addressTypesFor("shipping")); // ["shipping"]
 * ```
 */
export const addressTypesFor = (purpose: Purpose): ReadonlyArray<Party.AddressType> =>
  Match.value(purpose).pipe(
    Match.when("shipping", () => ["shipping"] as const),
    Match.whenOr("billing", "remittance", () => ["billing", "postal", "registered"] as const),
    Match.exhaustive,
  );

/**
 * The party's address for a purpose: the one its profile names, if the party
 * still has it, or the default of the first type that serves.
 */
export const addressFor = (
  { addresses }: Party.Party,
  purpose: Purpose,
  named: Option.Option<Party.PartyAddressId>,
): Option.Option<Address.Address> =>
  Arr.findFirst(addresses, ({ id }) => Option.contains(named, id)).pipe(
    Option.orElse(() =>
      Arr.head(
        Arr.flatMap(addressTypesFor(purpose), (type) =>
          Arr.filter(addresses, (each) => each.type === type && each.isDefault),
        ),
      ),
    ),
    Option.map(({ address }) => address),
  );

/**
 * The party's email address or phone number for a purpose: one kept for that
 * purpose by name (`purpose: "billing"`), or its preferred one.
 */
export const contactFor = (
  { contactMechanisms }: Party.Party,
  purpose: Purpose,
  kind: Party.ContactKind,
): Option.Option<string> => {
  const ofKind = Arr.filter(contactMechanisms, (each) => each.kind === kind);
  return Arr.findFirst(ofKind, (each) =>
    Option.exists(each.purpose, (kept) => kept.toLowerCase() === purpose),
  ).pipe(
    Option.orElse(() => Arr.findFirst(ofKind, ({ isPreferred }) => isPreferred)),
    Option.map(({ value }) => value),
  );
};
