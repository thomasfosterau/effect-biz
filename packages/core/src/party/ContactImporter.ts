/**
 * Brings the people to ask for at organisations in from a file.
 *
 * See {@link contacts} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Importer from "../imports/Importer.js";
import { type Has, Names, newReaches, personOf, Reaches, reachesOf } from "./internal/importing.js";
import * as Parties from "./Parties.js";
import * as Party from "./Party.js";
import * as PartyImporter from "./PartyImporter.js";

/** What {@link contacts} is known by. */
export const NAME = "party.contacts";

const Row = Schema.Struct({
  id: Schema.NonEmptyString,
  organisation: Schema.NonEmptyString,
  ...Names.fields,
  givenName: Party.Person.fields.givenName,
  role: Party.RelationshipInput.fields.role,
  title: Party.RelationshipInput.fields.title,
  ...Reaches.fields,
});

type Row = typeof Row.Type;

/** What duplicates of a row are looked for by, and what it is saved as. */
const draftOf = (row: Row) => ({
  details: personOf(row, Option.none(), () => true),
  contactMechanisms: reachesOf(row),
});

/** Who a row says that the person is at the organisation, over what it says nothing of. */
const relationOf = (
  row: Row,
  { relationships }: Party.Party,
  organisation: Party.PartyId,
  has: Has<Row>,
): Party.RelationshipInput => {
  const before = Array.findFirst(
    relationships,
    ({ kind, partyId }) => kind === "contact-of" && partyId === organisation,
  );
  const role = has("role")
    ? Option.fromUndefinedOr(row.role)
    : Option.flatMap(before, (stored) => stored.role);
  const title = has("title")
    ? Option.fromUndefinedOr(row.title)
    : Option.flatMap(before, (stored) => stored.title);
  return {
    kind: "contact-of",
    partyId: organisation,
    ...Record.getSomes({ role }),
    ...Record.getSomes({ title }),
  };
};

/**
 * The people to ask for at the organisations that `./PartyImporter` brought
 * in, each under an `id` of their own, which may be the `organisation`'s where
 * each has one.
 *
 * - `givenName` is needed; `familyName` and `preferredName` are not.
 * - `role` is what they do there, for a rule to read, such as
 *   `accounts-payable`, and `title` their job title as they write it.
 * - `email`, `phone` and `website` are the ways of reaching them.
 *
 * Each becomes a party. One that looks like a person who is here already is a
 * problem until `ImportJobs.choose` says what to do with it, as it is for
 * `./PartyImporter`. Somebody at two organisations is two rows with an `id`
 * each, and two parties: `Parties.merge` makes them one.
 *
 * A row that changed changes the person, whose other organisations stay. It
 * takes `party:list`, `party:create`, `party:read` and `party:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as ContactImporter from "@thomasfosterau/effect-biz/party/ContactImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties`.
 * console.log(Effect.isEffect(ContactImporter.contacts)); // true
 * ```
 */
export const contacts: Effect.Effect<Importer.Importer, never, Parties.Parties> = Importer.make({
  name: NAME,
  entity: Party.ENTITY,
  id: Party.PartyId,
  scope: "tenant",
  row: Row,
  key: ["id"],
  references: Schema.Struct({
    organisation: Importer.requiredReference(PartyImporter.NAME, Party.PartyId),
  }),
  create: (row, { organisation }) =>
    Parties.Parties.use((service) =>
      service.addContact({
        person: draftOf(row),
        organisation,
        ...Struct.pick(row, ["role", "title"]),
      }),
    ).pipe(Effect.map(({ person }) => person.id)),
  match: (row) =>
    Parties.Parties.use((service) => service.findDuplicates(draftOf(row))).pipe(
      Effect.map((candidates) =>
        Array.map(
          Array.filter(candidates, ({ party }) => Party.isPerson(party)),
          ({ party }) => party.id,
        ),
      ),
    ),
  ownCommits: "updates",
  update: Effect.fnUntraced(function* (id, row, { organisation }, { has }) {
    const service = yield* Parties.Parties;
    const person = yield* service.get(id);
    yield* service.update(id, { details: personOf(row, Option.some(person.details), has) });
    yield* Effect.forEach(
      newReaches(row, person),
      (reach) => service.addContactMechanism(id, reach),
      { concurrency: 1, discard: true },
    );
    yield* service.relate(id, relationOf(row, person, organisation, has));
  }),
});
