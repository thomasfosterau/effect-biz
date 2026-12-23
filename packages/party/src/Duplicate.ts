/**
 * Finding parties that may be the same one entered twice.
 *
 * {@link compare} scores a {@link Draft} (a party about to be created, or one
 * already stored) against a party from the evidence they share, and
 * {@link rank} orders the candidates. `Parties.findDuplicates` runs them over
 * the tenant's parties.
 *
 * Each kind of evidence has a weight, and they combine as independent
 * chances: a score is 1 less the product of what each leaves in doubt. A
 * shared identifier settles it, at 1.
 *
 * | Evidence | Organisation | Person |
 * | --- | --- | --- |
 * | `identifier`: one in common | 1 | 1 |
 * | `name`: the same words, or nearly | 0.7 | 0.45 |
 * | `email`: one in common | 0.6 | 0.6 |
 * | `phone`: one in common | 0.4 | 0.4, with a like name |
 * | `email-domain`: one in common, not a public mail host's | 0.3 | 0.3, with a like name |
 *
 * See {@link rank} for an example.
 *
 * @module
 */

import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Arr from "effect/Array";
import * as Eq from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Str from "effect/String";
import * as Party from "./Party.js";
import * as PartyRepository from "./PartyRepository.js";

/** What duplicates are looked for by. A {@link Party.Party} is one, and never its own duplicate. */
export interface Draft {
  /** The party's id, once it has one. */
  readonly id?: Party.PartyId;
  /** Its names. */
  readonly details: Party.Details;
  /** Its identifiers. */
  readonly identifiers?: ReadonlyArray<Identifier.Identifier>;
  /** The ways of reaching it. */
  readonly contactMechanisms?: ReadonlyArray<Pick<Party.ContactMechanism, "kind" | "value">>;
}

/** What a draft and a party have in common. */
export type Reason = "identifier" | "name" | "email" | "phone" | "email-domain";

/** A party that may be the draft's. */
export interface Candidate {
  /** The party. */
  readonly party: Party.Party;
  /** How likely it is to be the same one, from 0 to 1. */
  readonly score: number;
  /** What they have in common. */
  readonly reasons: ReadonlyArray<Reason>;
}

/** The score below which a party is not a candidate. */
export const MINIMUM_SCORE = 0.5;

/** The likeness from which two names count as the same. */
const LIKE_NAME = 0.8;

/** Words for a form of company, which two spellings of one name differ by. */
const LEGAL_FORMS = HashSet.fromIterable([
  "ab",
  "ag",
  "as",
  "bv",
  "co",
  "company",
  "corp",
  "corporation",
  "gmbh",
  "inc",
  "incorporated",
  "limited",
  "llc",
  "llp",
  "ltd",
  "lp",
  "nv",
  "oy",
  "plc",
  "proprietary",
  "pte",
  "pty",
  "sa",
  "sarl",
  "spa",
  "srl",
  "the",
]);

/** Hosts whose addresses say nothing of who employs their owner. */
const PUBLIC_MAIL = HashSet.fromIterable([
  "aol.com",
  "gmail.com",
  "gmx.com",
  "googlemail.com",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "me.com",
  "msn.com",
  "outlook.com",
  "proton.me",
  "protonmail.com",
  "yahoo.com",
]);

/** A name's words, in lower case without accents or punctuation. */
const wordsOf = (name: string): ReadonlyArray<string> =>
  Arr.filter(
    name
      .normalize("NFKD")
      .replaceAll(/[\p{M}'’.]/gu, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u),
    Str.isNonEmpty,
  );

/** The words that tell a name apart; all of them when it has no others. */
const tellingWords = (name: string): ReadonlyArray<string> => {
  const words = wordsOf(name);
  const telling = Arr.filter(words, (word) => !HashSet.has(LEGAL_FORMS, word));
  return Arr.isReadonlyArrayNonEmpty(telling) ? telling : words;
};

/** The names to compare a party by. */
const namesOf = (details: Party.Details): ReadonlyArray<string> =>
  Match.valueTags(details, {
    Organisation: ({ legalName, tradingNames }) => [legalName, ...tradingNames],
    Person: (person) => [Party.legalNameOf(person), Party.displayNameOf(person)],
  });

/** Every pair of neighbouring letters of a name, its words in order. */
const pairsOf = (name: string): ReadonlyArray<string> => {
  const letters = Arr.fromIterable(tellingWords(name).toSorted().join(" "));
  return Arr.zipWith(letters, letters.slice(1), (left, right) => left + right);
};

/** How alike two names are, from 0 to 1: the share of letter pairs in common (Dice's coefficient). */
const likeness = (left: string, right: string): number => {
  const mine = pairsOf(left);
  const theirs = pairsOf(right);
  const total = mine.length + theirs.length;
  if (total === 0) return Eq.equals(tellingWords(left), tellingWords(right)) ? 1 : 0;
  // Each pair of theirs is matched once.
  const unmatched = Arr.reduce(mine, theirs, (rest, pair) => {
    const at = rest.indexOf(pair);
    return at === -1 ? rest : rest.toSpliced(at, 1);
  });
  return (2 * (theirs.length - unmatched.length)) / total;
};

const valuesOf = ({ contactMechanisms = [] }: Draft, kind: Party.ContactKind) =>
  Arr.map(
    Arr.filter(contactMechanisms, (each) => each.kind === kind),
    ({ value }) => value.toLowerCase(),
  );

const domainsOf = (draft: Draft): ReadonlyArray<string> =>
  Arr.filter(
    Arr.map(valuesOf(draft, "email"), (email) => email.slice(email.lastIndexOf("@") + 1)),
    (domain) => !HashSet.has(PUBLIC_MAIL, domain),
  );

const phonesOf = (draft: Draft) => Arr.map(valuesOf(draft, "phone"), PartyRepository.phoneKey);

const share = <A>(left: ReadonlyArray<A>, right: ReadonlyArray<A>): boolean =>
  Arr.isReadonlyArrayNonEmpty(Arr.intersection(left, right));

/** What a kind of evidence is worth, between parties of a kind. */
const weightOf = (reason: Reason, kind: Party.Kind): number =>
  Match.value(reason).pipe(
    Match.when("identifier", () => 1),
    // Two people may well share a name; two organisations seldom do.
    Match.when("name", () => (kind === "Person" ? 0.45 : 0.7)),
    Match.when("email", () => 0.6),
    Match.when("phone", () => 0.4),
    Match.when("email-domain", () => 0.3),
    Match.exhaustive,
  );

/** What a draft and a party of the same kind have in common. */
const reasonsOf = (draft: Draft, party: Party.Party): ReadonlyArray<Reason> => {
  const isLikeNamed = Arr.some(namesOf(draft.details), (left) =>
    Arr.some(namesOf(party.details), (right) => likeness(left, right) >= LIKE_NAME),
  );
  // Colleagues share a switchboard and a domain, and are not one person.
  const canShareWork = isLikeNamed || draft.details._tag === "Organisation";
  const evidence: ReadonlyArray<readonly [Reason, boolean]> = [
    ["identifier", share(draft.identifiers ?? [], party.identifiers)],
    ["name", isLikeNamed],
    ["email", share(valuesOf(draft, "email"), valuesOf(party, "email"))],
    ["phone", canShareWork && share(phonesOf(draft), phonesOf(party))],
    ["email-domain", canShareWork && share(domainsOf(draft), domainsOf(party))],
  ];
  return Arr.map(
    Arr.filter(evidence, ([, holds]) => holds),
    ([reason]) => reason,
  );
};

/**
 * The party as a candidate for the draft, when they are of one kind and score
 * at least {@link MINIMUM_SCORE}. Identifiers are compared as they are
 * stored: normalise the draft's first.
 */
export const compare = (draft: Draft, party: Party.Party): Option.Option<Candidate> => {
  const kind = party.details._tag;
  if (draft.details._tag !== kind || draft.id === party.id) return Option.none();
  const reasons = reasonsOf(draft, party);
  const doubt = Arr.reduce(reasons, 1, (left, reason) => left * (1 - weightOf(reason, kind)));
  return Option.liftPredicate(
    { party, score: 1 - doubt, reasons },
    ({ score }) => score >= MINIMUM_SCORE,
  );
};

const ranking: O.Order<Candidate> = O.combine(
  O.mapInput(O.flip(O.Number), ({ score }: Candidate) => score),
  O.mapInput(O.String, ({ party }: Candidate) => party.id),
);

/**
 * The parties that may be the draft's, the likeliest first.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Duplicate from "@thomasfosterau/effect-biz-party/Duplicate";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 *
 * const party = new Party.Party({
 *   id: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   displayName: "Acme Holdings",
 *   details: new Party.Organisation({ legalName: "Acme Holdings Pty Ltd", tradingNames: [] }),
 *   roles: [],
 *   identifiers: [],
 *   addresses: [],
 *   contactMechanisms: [],
 *   relationships: [],
 *   accounts: [],
 *   tags: [],
 *   extensions: {},
 *   mergedInto: Option.none(),
 *   audit: new Audit.AuditFields({
 *     createdAt: DateTime.makeUnsafe(0),
 *     createdBy: "importer",
 *     updatedAt: DateTime.makeUnsafe(0),
 *     updatedBy: "importer",
 *     version: 1,
 *     archivedAt: Option.none(),
 *   }),
 * });
 * const draft = {
 *   details: new Party.Organisation({ legalName: "ACME Holdings Limited", tradingNames: [] }),
 * };
 * console.log(Duplicate.rank(draft, [party]).map(({ reasons }) => reasons)); // [["name"]]
 * ```
 */
export const rank = (draft: Draft, parties: ReadonlyArray<Party.Party>): ReadonlyArray<Candidate> =>
  Arr.sort(Arr.getSomes(Arr.map(parties, (party) => compare(draft, party))), ranking);

/** How many of a name's words {@link queriesFor} searches for. */
const SEARCHED_WORDS = 3;

/**
 * The queries that between them find every party worth comparing to a draft:
 * by identifier, email address and phone number, and by the longest words of
 * its names.
 */
export const queriesFor = (draft: Draft): ReadonlyArray<PartyRepository.PartyQuery> => {
  // As written, accents and all: that is what a search compares.
  const written = Arr.flatMap(namesOf(draft.details), (name) =>
    name.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u),
  );
  const words = Arr.sort(
    Arr.filter(Arr.dedupe(written), (word) => word.length > 1 && !HashSet.has(LEGAL_FORMS, word)),
    O.mapInput(O.flip(O.Number), (word: string) => word.length),
  ).slice(0, SEARCHED_WORDS);
  const queries: ReadonlyArray<PartyRepository.PartyQuery> = [
    ...Arr.map(draft.identifiers ?? [], (identifier) => ({ identifier })),
    ...Arr.map(valuesOf(draft, "email"), (email) => ({ email })),
    ...Arr.map(valuesOf(draft, "phone"), (phone) => ({ phone })),
    ...Arr.map(words, (search) => ({ search })),
  ];
  return Arr.map(queries, (query) => ({
    ...query,
    kind: draft.details._tag,
    archived: "include" as const,
  }));
};
