/**
 * What a party is found by, as rows of one shape, and the conditions of a
 * query on them. The in-memory repository compares the two; the SQL one
 * stores the first in a table and looks the second up there. So both find the
 * same parties, folding case and shortening phone numbers in this one place.
 *
 * @internal
 */

import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Party from "../Party.js";
import type { PartyQuery } from "../PartyRepository.js";

/** What a lookup is of. */
export type LookupKind =
  | "account"
  | "email"
  | "identifier"
  | "merged-into"
  | "name"
  | "phone"
  | "related-to"
  | "role"
  | "tag";

/** One thing a party is found by. */
export interface Lookup {
  readonly kind: LookupKind;
  /** An identifier's scheme or an account's type; empty for any other kind. */
  readonly qualifier: string;
  readonly value: string;
}

const lookup = (kind: LookupKind, value: string, qualifier = ""): Lookup => ({
  kind,
  qualifier,
  value,
});

/** `PartyRepository.phoneKey`. */
export const phoneKey = (phone: string): string =>
  phone
    .replace(/\s*(x|ext\.?)\s*\d+$/i, "")
    .replaceAll(/\D/g, "")
    .slice(-8);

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
    Match.when("phone", () => [lookup("phone", phoneKey(value))]),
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
export const conditionsOf = (query: PartyQuery): ReadonlyArray<Lookup> =>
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
    Option.map(Option.fromUndefinedOr(query.phone), (phone) => lookup("phone", phoneKey(phone))),
    Option.map(Option.fromUndefinedOr(query.relatedTo), (id) => lookup("related-to", id)),
    Option.map(Option.fromUndefinedOr(query.mergedInto), (id) => lookup("merged-into", id)),
  ]);

/** The text a name must contain, unless the search is blank. */
export const searchOf = ({ search }: PartyQuery): Option.Option<string> =>
  Option.filter(
    Option.map(Option.fromUndefinedOr(search), (text) => text.trim().toLowerCase()),
    (text) => text !== "",
  );

/** Whether two lookups are of the same thing. */
export const isSame = (left: Lookup, right: Lookup): boolean =>
  left.kind === right.kind && left.qualifier === right.qualifier && left.value === right.value;
