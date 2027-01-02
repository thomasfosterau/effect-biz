/** What `find` must agree with: the conditions of a party's query, on a party. */
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

/** Whether what a query asks for, if anything, holds. */
const holds = <A>(asked: Option.Option<A>, meets: (value: A) => boolean) =>
  Option.match(asked, { onNone: () => true, onSome: meets });

const namesOf = ({ displayName, details }: Party.Party): ReadonlyArray<string> => [
  displayName,
  ...Match.valueTags(details, {
    Organisation: ({ legalName, tradingNames }) => [legalName, ...tradingNames],
    Person: ({ givenName, familyName, preferredName }) => [
      `${givenName} ${Option.getOrElse(familyName, () => "")}`.trim(),
      ...Option.toArray(preferredName),
    ],
  }),
];

/** Whether a party meets the conditions a `PartyQuery` adds to core's `Query`, and its `search`. */
export const isPartyOf = (party: Party.Party, query: Party.PartyQuery): boolean => {
  const reachedBy = (kind: Party.ContactKind, keyOf: (value: string) => string, value: string) =>
    Array.some(
      party.contactMechanisms,
      (each) => each.kind === kind && keyOf(each.value) === keyOf(value),
    );
  return (
    // The merged are found only by what they were merged into.
    Option.getOrUndefined(party.mergedInto) === query.mergedInto &&
    Array.some(namesOf(party), (name) =>
      name.toLowerCase().includes((query.search ?? "").trim().toLowerCase()),
    ) &&
    holds(Option.fromUndefinedOr(query.kind), (kind) => party.details._tag === kind) &&
    holds(Option.fromUndefinedOr(query.role), (role) => party.roles.includes(role)) &&
    holds(Option.fromUndefinedOr(query.tag), (tag) => party.tags.includes(tag)) &&
    holds(Option.fromUndefinedOr(query.identifier), ({ scheme, value }) =>
      Array.some(party.identifiers, (each) => each.scheme === scheme && each.value === value),
    ) &&
    holds(Option.fromUndefinedOr(query.account), ({ type, id }) =>
      Array.some(party.accounts, (each) => each.type === type && each.id === id),
    ) &&
    holds(Option.fromUndefinedOr(query.email), (email) =>
      reachedBy("email", (value) => value.trim().toLowerCase(), email),
    ) &&
    holds(Option.fromUndefinedOr(query.phone), (phone) =>
      reachedBy("phone", Party.phoneKey, phone),
    ) &&
    holds(Option.fromUndefinedOr(query.relatedTo), (id) =>
      Array.some(party.relationships, ({ partyId }) => partyId === id),
    )
  );
};
