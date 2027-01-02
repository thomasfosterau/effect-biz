/** What a party is found by: rows of a table of its own, and conditions on them. */

import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { isSame, type Lookup as Found } from "../../internal/lookupTable.js";

/** An identifier's lookup is qualified by its scheme, and an account's by its type. */
type Lookup = Found<
  | "account"
  | "email"
  | "identifier"
  | "merged-into"
  | "name"
  | "phone"
  | "related-to"
  | "role"
  | "tag"
>;

const lookup = (kind: Lookup["kind"], value: string, qualifier = ""): Lookup => ({
  kind,
  qualifier,
  value,
});

/** Every name a party goes by. */
const namesOf = ({ displayName, details }: Party.Party): ReadonlyArray<string> => [
  displayName,
  ...Match.valueTags(details, {
    Organisation: ({ legalName, tradingNames }) => [legalName, ...tradingNames],
    Person: ({ givenName, familyName, preferredName }) => [
      [givenName, ...Option.toArray(familyName)].join(" "),
      ...Option.toArray(preferredName),
    ],
  }),
];

const contactLookups = ({ kind, value }: Party.ContactMechanism): ReadonlyArray<Lookup> =>
  Match.value(kind).pipe(
    Match.when("email", () => [lookup("email", value.toLowerCase())]),
    Match.when("phone", () => [lookup("phone", Party.phoneKey(value))]),
    Match.when("website", () => []),
    Match.exhaustive,
  );

/** Everything a party is found by, each once. */
export const lookupsOf = (party: Party.Party): ReadonlyArray<Lookup> =>
  Array.dedupeWith(
    [
      ...Array.map(namesOf(party), (name) => lookup("name", name.toLowerCase())),
      ...Array.map(party.roles, (role) => lookup("role", role)),
      ...Array.map(party.tags, (tag) => lookup("tag", tag)),
      ...Array.map(party.identifiers, ({ scheme, value }) => lookup("identifier", value, scheme)),
      ...Array.map(party.accounts, ({ type, id }) => lookup("account", id, type)),
      ...Array.flatMap(party.contactMechanisms, contactLookups),
      ...Array.map(party.relationships, ({ partyId }) => lookup("related-to", partyId)),
      ...Array.map(Option.toArray(party.mergedInto), (id) => lookup("merged-into", id)),
    ],
    isSame,
  );

/** The lookups a query asks for, all of which a party must have. */
export const conditionsOf = (query: Party.PartyQuery): ReadonlyArray<Lookup> =>
  Array.getSomes([
    Option.map(Option.fromUndefinedOr(query.role), (role) => lookup("role", role)),
    Option.map(Option.fromUndefinedOr(query.tag), (tag) => lookup("tag", tag)),
    Option.map(Option.fromUndefinedOr(query.identifier), ({ scheme, value }) =>
      lookup("identifier", value, scheme),
    ),
    Option.map(Option.fromUndefinedOr(query.account), ({ type, id }) =>
      lookup("account", id, type),
    ),
    Option.map(Option.fromUndefinedOr(query.email), (email) =>
      lookup("email", email.trim().toLowerCase()),
    ),
    Option.map(Option.fromUndefinedOr(query.phone), (phone) =>
      lookup("phone", Party.phoneKey(phone)),
    ),
    Option.map(Option.fromUndefinedOr(query.relatedTo), (id) => lookup("related-to", id)),
    Option.map(Option.fromUndefinedOr(query.mergedInto), (id) => lookup("merged-into", id)),
  ]);
