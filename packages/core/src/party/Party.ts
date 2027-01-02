/**
 * The party model: an organisation or a person the business deals with, as
 * customer, supplier, contact or employee, which every other module refers to
 * by {@link PartyId}.
 *
 * A {@link Party} is one record however many roles it plays. It is written
 * only through `./Parties`, which validates, authorises and records each
 * change; this module is its schemas and the inputs those commands take.
 *
 * See {@link Party} for an example.
 *
 * @module
 */

import * as Address from "../Address.js";
import * as Audit from "../Audit.js";
import * as Extension from "../Extension.js";
import * as Id from "../Id.js";
import * as Identifier from "../Identifier.js";
import * as PersonalData from "../PersonalData.js";
import type * as Query from "../Query.js";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** The kind of entity a party is: what errors, events, extensions and policies name. */
export const ENTITY = "Party";

/** The id of a party. */
export const PartyId = Id.make("PartyId");

/** A party's id. */
export type PartyId = typeof PartyId.Type;

/** The id of one of a party's addresses. */
export const PartyAddressId = Id.make("PartyAddressId");

/** An address's id within its party. */
export type PartyAddressId = typeof PartyAddressId.Type;

/** The id of one of a party's contact mechanisms. */
export const ContactMechanismId = Id.make("ContactMechanismId");

/** A contact mechanism's id within its party. */
export type ContactMechanismId = typeof ContactMechanismId.Type;

/** Text that is not blank and has no space around it. */
const Text = Schema.Trimmed.check(Schema.isNonEmpty());

const PersonName = Text.pipe(PersonalData.annotate("identity"));

/** What makes a party an organisation: its names. */
export class Organisation extends Schema.TaggedClass<
  Organisation,
  { readonly brand: unique symbol }
>("@effect-biz/party/Party/Organisation")("Organisation", {
  /** The registered legal name. */
  legalName: Text,
  /** The names it trades under. */
  tradingNames: Schema.Array(Text),
}) {}

/** What makes a party a person: their names. */
export class Person extends Schema.TaggedClass<Person, { readonly brand: unique symbol }>(
  "@effect-biz/party/Party/Person",
)("Person", {
  /** The given name, or the only name. */
  givenName: PersonName,
  /** The family name, when they have one. */
  familyName: Schema.OptionFromNullOr(PersonName).pipe(PersonalData.annotate("identity")),
  /** What they go by, when it is not their given name. */
  preferredName: Schema.OptionFromNullOr(PersonName).pipe(PersonalData.annotate("identity")),
}) {}

/** An organisation's or a person's own fields. */
export const Details = Schema.Union([Organisation, Person]);

/** An organisation's or a person's own fields. */
export type Details = typeof Details.Type;

/** Whether a party is an organisation or a person. */
export type Kind = Details["_tag"];

/**
 * A role a party plays, in kebab case. `"customer"`, `"supplier"`,
 * `"contact"` and `"employee"` are this family's; a host adds its own.
 */
export const Role = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/));

/** A role a party plays, in kebab case. */
export type Role = typeof Role.Type;

/** What an address is for. */
export const AddressType = Schema.Literals(["billing", "shipping", "registered", "postal"]);

/** What an address is for. */
export type AddressType = typeof AddressType.Type;

/** One of a party's addresses. Exactly one of each type a party has is the default. */
export class PartyAddress extends Schema.Class<PartyAddress, { readonly brand: unique symbol }>(
  "@effect-biz/party/Party/PartyAddress",
)({
  /** Its id within the party. */
  id: PartyAddressId,
  /** What it is for. */
  type: AddressType,
  /** What tells it apart from others of its type: `"Warehouse"`. */
  label: Schema.OptionFromNullOr(Text),
  /** The address. */
  address: Address.Address,
  /** Whether it is the one to use for its type. */
  isDefault: Schema.Boolean,
}) {}

/** The ways of reaching a party. */
export const ContactKind = Schema.Literals(["email", "phone", "website"]);

/** A way of reaching a party. */
export type ContactKind = typeof ContactKind.Type;

const isWebAddress = (value: string): boolean => URL.canParse(value) && /^https?:\/\//i.test(value);

/** Whether a value is well formed for its kind. Deliverability is not this check's to know. */
export const isContactValue = (kind: ContactKind, value: string): boolean =>
  Match.value(kind).pipe(
    Match.when("email", () => /^[^\s@]+@[^\s@]+$/.test(value)),
    Match.when("phone", () => /^[+(]?\d[\d\s().-]*(\s*(x|ext\.?)\s*\d+)?$/i.test(value)),
    Match.when("website", () => isWebAddress(value)),
    Match.exhaustive,
  );

const contactValue = Schema.makeFilter(
  ({ kind, value }: { readonly kind: ContactKind; readonly value: string }) =>
    isContactValue(kind, value) || { path: ["value"], issue: `Not a valid ${kind}` },
  {
    identifier: "ContactValue",
    title: "Contact value",
    description: "A value well formed for its kind: an email address, a phone number or a URL",
    expected: "a value well formed for its kind",
  },
);

/** One way of reaching a party. Exactly one of each kind a party has is preferred. */
export class ContactMechanism extends Schema.Class<
  ContactMechanism,
  { readonly brand: unique symbol }
>("@effect-biz/party/Party/ContactMechanism")(
  Schema.Struct({
    /** Its id within the party. */
    id: ContactMechanismId,
    /** What it is. */
    kind: ContactKind,
    /** The email address, phone number or URL. */
    value: Text.pipe(PersonalData.annotate("contact")),
    /** What it is used for: `"accounts"`, `"work"`. */
    purpose: Schema.OptionFromNullOr(Text),
    /** Whether it is the one to use for its kind. */
    isPreferred: Schema.Boolean,
  }).check(contactValue),
) {}

/**
 * How a party relates to another, read from the party that holds it: a person
 * is `"contact-of"` an organisation.
 */
export const RelationshipKind = Schema.Literals(["contact-of", "subsidiary-of", "parent-of"]);

/** How a party relates to another. */
export type RelationshipKind = typeof RelationshipKind.Type;

/** A party's relationship to another: at most one of each kind to each party. */
export class Relationship extends Schema.Class<Relationship, { readonly brand: unique symbol }>(
  "@effect-biz/party/Party/Relationship",
)({
  /** How this party relates to the other. */
  kind: RelationshipKind,
  /** The other party. */
  partyId: PartyId,
  /** What this party does there, for a rule to read: `"manager"`. */
  role: Schema.OptionFromNullOr(Role),
  /** The job title as they write it: `"Head of Operations"`. */
  title: Schema.OptionFromNullOr(Text).pipe(PersonalData.annotate("employment")),
}) {}

/**
 * One of the host's accounts, as effect-auth names a principal:
 * `{ type: "User", id: "u1" }`. effect-biz authenticates nobody: the host
 * says which account a request is from.
 */
export const Account = Schema.Struct({
  /** The principal's entity type: `"User"`. */
  type: Schema.NonEmptyString,
  /** The host's id for it. */
  id: Schema.NonEmptyString,
});

/** One of the host's accounts. */
export type Account = typeof Account.Type;

/**
 * An organisation or a person the business deals with.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 *
 * const person = new Party.Person({
 *   givenName: "Alexandra",
 *   familyName: Option.some("Nguyen"),
 *   preferredName: Option.some("Alex"),
 * });
 * console.log(Party.displayNameOf(person)); // "Alex Nguyen"
 * ```
 */
export class Party extends Schema.Class<Party, { readonly brand: unique symbol }>(
  "@effect-biz/party/Party/Party",
)({
  /** The party's id. */
  id: PartyId,
  /** The name to show and sort by. */
  displayName: Text.pipe(PersonalData.annotate("identity")),
  /** Its fields as an organisation or a person. */
  details: Details,
  /** The roles it plays, each once. */
  roles: Schema.Array(Role),
  /** Its business and tax identifiers. No two parties of a tenant share one. */
  identifiers: Schema.Array(Identifier.Identifier),
  /** Its addresses. */
  addresses: Schema.Array(PartyAddress),
  /** The ways of reaching it. */
  contactMechanisms: Schema.Array(ContactMechanism),
  /** Its relationships to other parties. */
  relationships: Schema.Array(Relationship),
  /** The accounts this person signs in with. An account is linked to one party of a tenant. */
  accounts: Schema.Array(Account),
  /** The host's labels for it, each once. */
  tags: Schema.Array(Text),
  /** The host's own fields (`Extension`). */
  extensions: Extension.Extensions,
  /**
   * The party this one was merged into (`Parties.merge`). It then holds only
   * its names, roles, tags and extensions, and changes no more.
   */
  mergedInto: Schema.OptionFromNullOr(PartyId),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** The name a party is shown by when none is given: its first trading name, or how a person is addressed. */
export const displayNameOf = (details: Details): string =>
  Match.valueTags(details, {
    Organisation: ({ legalName, tradingNames }) => tradingNames[0] ?? legalName,
    Person: ({ givenName, familyName, preferredName }) =>
      [Option.getOrElse(preferredName, () => givenName), ...Option.toArray(familyName)].join(" "),
  });

/** The name a party is known by formally: an organisation's legal name, or a person's given and family names. */
export const legalNameOf = (details: Details): string =>
  Match.valueTags(details, {
    Organisation: ({ legalName }) => legalName,
    Person: ({ givenName, familyName }) => [givenName, ...Option.toArray(familyName)].join(" "),
  });

/** An address to add to a party, or to replace one with. */
export const AddressInput = Schema.Struct({
  /** What it is for. */
  type: AddressType,
  /** The address. */
  address: Address.Address,
  /** What tells it apart from others of its type. */
  label: Schema.optionalKey(Text),
  /** Makes it the default of its type. The first of a type always is. */
  makeDefault: Schema.optionalKey(Schema.Boolean),
});

/** An address to add to a party, or to replace one with. */
export type AddressInput = typeof AddressInput.Type;

/** A way of reaching a party to add, or to replace one with. */
export const ContactMechanismInput = Schema.Struct({
  /** What it is. */
  kind: ContactKind,
  /** The email address, phone number or URL. */
  value: Text.pipe(PersonalData.annotate("contact")),
  /** What it is used for. */
  purpose: Schema.optionalKey(Text),
  /** Makes it the preferred one of its kind. The first of a kind always is. */
  makePreferred: Schema.optionalKey(Schema.Boolean),
}).check(contactValue);

/** A way of reaching a party to add, or to replace one with. */
export type ContactMechanismInput = typeof ContactMechanismInput.Type;

/** A relationship to add to a party, replacing any of its kind to the same party. */
export const RelationshipInput = Schema.Struct({
  /** How this party relates to the other. */
  kind: RelationshipKind,
  /** The other party. */
  partyId: PartyId,
  /** What this party does there. */
  role: Schema.optionalKey(Role),
  /** The job title as they write it. */
  title: Schema.optionalKey(Text.pipe(PersonalData.annotate("employment"))),
});

/** A relationship to add to a party. */
export type RelationshipInput = typeof RelationshipInput.Type;

/** What creating a party takes; everything but its details is optional. */
export const CreateInput = Schema.Struct({
  /** Its fields as an organisation or a person. */
  details: Details,
  /** The name to show; {@link displayNameOf} its details by default. */
  displayName: Schema.optionalKey(Party.fields.displayName),
  /** The roles it plays. */
  roles: Schema.optionalKey(Party.fields.roles),
  /** Its identifiers. */
  identifiers: Schema.optionalKey(Party.fields.identifiers),
  /** Its addresses. */
  addresses: Schema.optionalKey(Schema.Array(AddressInput)),
  /** The ways of reaching it. */
  contactMechanisms: Schema.optionalKey(Schema.Array(ContactMechanismInput)),
  /** Its tags. */
  tags: Schema.optionalKey(Party.fields.tags),
  /** The host's own fields. */
  extensions: Schema.optionalKey(Extension.Extensions),
});

/** What creating a party takes. */
export type CreateInput = typeof CreateInput.Type;

/** A person to make a contact of an organisation, each stored already (its id) or to create. */
export const ContactInput = Schema.Struct({
  /** The person. */
  person: Schema.Union([PartyId, CreateInput]),
  /** The organisation they are a contact of. */
  organisation: Schema.Union([PartyId, CreateInput]),
  /** What they do there. */
  role: RelationshipInput.fields.role,
  /** Their job title as they write it. */
  title: RelationshipInput.fields.title,
});

/** A person to make a contact of an organisation. */
export type ContactInput = typeof ContactInput.Type;

/** The fields to change on a party; one left out stays as it is. */
export const UpdateInput = Schema.Struct({
  /** Its new details, of the same kind. A display name that came from the old ones follows them. */
  details: Schema.optionalKey(Details),
  /** Its new display name. */
  displayName: Schema.optionalKey(Party.fields.displayName),
  /** All of its identifiers. */
  identifiers: Schema.optionalKey(Party.fields.identifiers),
  /** All of its tags. */
  tags: Schema.optionalKey(Party.fields.tags),
  /** The extensions to set; the other namespaces stay. */
  extensions: Schema.optionalKey(Extension.Extensions),
  /** The extension namespaces to remove. */
  removeExtensions: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** The fields to change on a party. */
export type UpdateInput = typeof UpdateInput.Type;

/**
 * Which party each of these comes from when parties are merged: the survivor
 * or one of the merged. The survivor, unless told otherwise.
 */
export const MergeChoices = Schema.Struct({
  /** Whose names to keep. */
  details: Schema.optionalKey(PartyId),
  /** Whose display name to keep; the one that goes with `details` when only that is given. */
  displayName: Schema.optionalKey(PartyId),
  /** Whose extension wins where several parties have one under the same namespace. */
  extensions: Schema.optionalKey(PartyId),
});

/** Which party each of these comes from when parties are merged. */
export type MergeChoices = typeof MergeChoices.Type;

/** Whether a party is an organisation. */
export const isOrganisation = (party: Party): party is Party & { readonly details: Organisation } =>
  Predicate.isTagged(party.details, "Organisation");

/** Whether a party is a person. */
export const isPerson = (party: Party): party is Party & { readonly details: Person } =>
  Predicate.isTagged(party.details, "Person");

/**
 * A query over parties: core's `Query`, whose `search` matches any of a
 * party's names, and conditions on what a party holds. All must hold.
 */
export interface PartyQuery extends Query.Query<Party> {
  /** Organisations or people only. */
  readonly kind?: Kind;
  /** Parties that play this role. */
  readonly role?: string;
  /** Parties with this tag. */
  readonly tag?: string;
  /** The party with this identifier. */
  readonly identifier?: Pick<Identifier.Identifier, "scheme" | "value">;
  /** Parties with this email address, in any case. */
  readonly email?: string;
  /** Parties that hold a relationship to this one: an organisation's contacts. */
  readonly relatedTo?: PartyId;
  /** The party this account is linked to. */
  readonly account?: Account;
  /** Parties with this phone number, compared by {@link phoneKey}. */
  readonly phone?: string;
  /** The parties merged into this one, which no other query returns. */
  readonly mergedInto?: PartyId;
}

/**
 * What two phone numbers are compared by: the last eight digits before any
 * extension, so that a number written with its country code and one without
 * meet. Two different numbers can share it.
 *
 * @example
 * ```ts
 * import * as Party from "@thomasfosterau/effect-biz/party/Party";
 *
 * console.log(Party.phoneKey("+61 2 5550 1234 ext 9") === Party.phoneKey("(02) 5550 1234")); // true
 * ```
 */
export const phoneKey = (phone: string): string =>
  phone
    .replace(/\s*(x|ext\.?)\s*\d+$/i, "")
    .replaceAll(/\D/g, "")
    .slice(-8);
