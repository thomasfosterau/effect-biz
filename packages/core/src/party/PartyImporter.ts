/**
 * Brings organisations and people in from a file, for the importers of other
 * modules to name.
 *
 * See {@link parties} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Importer from "../imports/Importer.js";
import * as Parties from "./Parties.js";
import * as Party from "./Party.js";

/** What {@link parties} is known by. */
export const NAME = "party.parties";

const { legalName } = Party.Organisation.fields;
const { givenName } = Party.Person.fields;
const { value: contact } = Party.ContactMechanism.fields;

/** A way of reaching somebody, as a cell has it. */
const reachedBy = (kind: Party.ContactKind) =>
  Schema.optionalKey(
    contact.check(
      Schema.makeFilter((value: string) => Party.isContactValue(kind, value), {
        identifier: `Contact.${kind}`,
        title: `Contact ${kind}`,
        description: `A well-formed ${kind}`,
        expected: `a valid ${kind}`,
      }),
    ),
  );

const Names = Schema.Struct({
  kind: Schema.optionalKey(Schema.Literals(["organisation", "person"])),
  legalName: Schema.optionalKey(legalName),
  givenName: Schema.optionalKey(givenName),
  familyName: Schema.optionalKey(givenName),
  preferredName: Schema.optionalKey(givenName),
});

type Names = typeof Names.Type;

const isOrganisation = ({ kind, legalName: named }: Names): boolean =>
  kind === "organisation" || (kind === undefined && named !== undefined);

const Row = Schema.Struct({
  ...Names.fields,
  id: Schema.NonEmptyString,
  email: reachedBy("email"),
  phone: reachedBy("phone"),
}).check(
  Schema.makeFilter(
    (row) =>
      isOrganisation(row)
        ? row.legalName !== undefined || {
            path: ["legalName"],
            issue: "An organisation needs a legal name",
          }
        : row.givenName !== undefined || {
            path: ["givenName"],
            issue: "A person needs a given name",
          },
    {
      identifier: "PartyNames",
      title: "Names",
      description: "The names of an organisation or of a person",
      expected: "a legal name for an organisation, or a given name for a person",
    },
  ),
);

type Row = typeof Row.Type;

/** The names that a row gives, over those that it says nothing of. */
const detailsOf = (
  row: Row,
  stored: Option.Option<Party.Details>,
  has: (field: keyof Names) => boolean,
): Party.Details => {
  if (isOrganisation(row)) {
    return new Party.Organisation({
      legalName: row.legalName ?? "",
      tradingNames: Option.match(Option.filter(stored, Schema.is(Party.Organisation)), {
        onNone: () => [],
        onSome: ({ tradingNames }) => tradingNames,
      }),
    });
  }
  const before = Option.filter(stored, Schema.is(Party.Person));
  const named = (field: "familyName" | "preferredName") =>
    has(field)
      ? Option.fromUndefinedOr(row[field])
      : Option.flatMap(before, (person) => person[field]);
  return new Party.Person({
    givenName: row.givenName ?? "",
    familyName: named("familyName"),
    preferredName: named("preferredName"),
  });
};

const reachesOf = ({ email, phone }: Row): ReadonlyArray<Party.ContactMechanismInput> =>
  Array.getSomes([
    Option.map(Option.fromUndefinedOr(email), (value) => ({ kind: "email" as const, value })),
    Option.map(Option.fromUndefinedOr(phone), (value) => ({ kind: "phone" as const, value })),
  ]);

/**
 * The tenant's organisations and people, each under the `id` that the source
 * knows it by. An organisation has a `legalName`; a person has a `givenName`
 * and may have a `familyName` and a `preferredName`. `kind`, which is
 * `organisation` or `person`, is needed only where a row has both. Either may
 * have an `email` and a `phone`.
 *
 * One that was brought in before is given its new names, and a new email
 * address or phone number beside those it has, as the preferred one. Nothing
 * says yet that a row looks like a party that came from elsewhere: it is
 * brought in as another.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
 * import * as PartyImporter from "@thomasfosterau/effect-biz/party/PartyImporter";
 *
 * // Give it `Parties`, and give it to the layer of `ImportJobs`.
 * const importers = Importer.layer(Effect.all([PartyImporter.parties]));
 *
 * console.log(Layer.isLayer(importers)); // true
 * ```
 */
export const parties: Effect.Effect<Importer.Importer, never, Parties.Parties> = Importer.make({
  name: NAME,
  entity: Party.ENTITY,
  id: Party.PartyId,
  scope: "tenant",
  row: Row,
  key: ["id"],
  references: Schema.Struct({}),
  create: (row) =>
    Parties.Parties.use((service) =>
      service.create({
        details: detailsOf(row, Option.none(), () => true),
        contactMechanisms: reachesOf(row),
      }),
    ).pipe(Effect.map(({ id }) => id)),
  ownCommits: "updates",
  update: (id, row, _, columns) =>
    Parties.Parties.use(
      Effect.fnUntraced(function* (service) {
        const { details, contactMechanisms } = yield* service.get(id);
        yield* service.update(id, {
          details: detailsOf(row, Option.some(details), columns.has),
        });
        yield* Effect.forEach(
          Array.filter(
            reachesOf(row),
            ({ kind, value }) =>
              !Array.some(contactMechanisms, (each) => each.kind === kind && each.value === value),
          ),
          (reach) => service.addContactMechanism(id, { ...reach, makePreferred: true }),
          { concurrency: 1, discard: true },
        );
      }),
    ),
});
