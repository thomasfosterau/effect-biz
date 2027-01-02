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
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Identifier from "../Identifier.js";
import * as Importer from "../imports/Importer.js";
import * as Parties from "./Parties.js";
import * as Party from "./Party.js";
import {
  AddressCells,
  addressColumns,
  addressIssues,
  addressOf,
  type Has,
  Names,
  newReaches,
  personOf,
  Reaches,
  reachesOf,
} from "./internal/importing.js";

/** What {@link parties} is known by. */
export const NAME = "party.parties";

const { legalName } = Party.Organisation.fields;
const { scheme, value: identifier } = Identifier.Identifier.fields;

const Cells = Schema.Struct({
  id: Schema.NonEmptyString,
  kind: Schema.optionalKey(Schema.Literals(["organisation", "person"])),
  legalName: Schema.optionalKey(legalName),
  tradingName: Schema.optionalKey(legalName),
  ...Names.fields,
  roles: Schema.optionalKey(Importer.several(Party.Role)),
  tags: Schema.optionalKey(Importer.several(Schema.NonEmptyString)),
  identifierScheme: Schema.optionalKey(scheme),
  identifier: Schema.optionalKey(identifier),
  ...Reaches.fields,
  ...AddressCells.fields,
  addressType: Schema.optionalKey(Party.AddressType),
});

type Cells = typeof Cells.Type;

const isOrganisation = ({ kind, legalName: named }: Cells): boolean =>
  kind === "organisation" || (kind === undefined && named !== undefined);

/** The name that a row lacks, if it does. */
const nameIssues = (row: Cells) => {
  if (isOrganisation(row)) {
    return row.legalName === undefined
      ? [{ path: ["legalName"], issue: "An organisation needs a legal name" }]
      : [];
  }
  return row.givenName === undefined
    ? [{ path: ["givenName"], issue: "A person needs a given name" }]
    : [];
};

const Row = Cells.check(
  Schema.makeFilter(
    (row) => [
      ...nameIssues(row),
      ...(row.identifier !== undefined && row.identifierScheme === undefined
        ? [{ path: ["identifierScheme"], issue: "An identifier needs a scheme" }]
        : []),
      ...addressIssues(row),
    ],
    {
      identifier: "PartyCells",
      title: "Party",
      description: "The names of an organisation or of a person, and what goes with them",
      expected: "a legal name for an organisation, or a given name for a person",
    },
  ),
);

/** The names that a row gives, over those that it says nothing of. */
const detailsOf = (
  row: Cells,
  stored: Option.Option<Party.Details>,
  has: Has<Cells>,
): Party.Details => {
  if (!isOrganisation(row)) return personOf(row, stored, has);
  const before = Option.match(Option.filter(stored, Schema.is(Party.Organisation)), {
    onNone: () => [],
    onSome: ({ tradingNames }) => tradingNames,
  });
  const named = row.tradingName === undefined ? [] : [row.tradingName];
  return new Party.Organisation({
    legalName: row.legalName ?? "",
    // The one it is known by comes first.
    tradingNames: Array.dedupe([...named, ...before]),
  });
};

/** The identifier that a row gives, if it gives one. */
const identifiersOf = (row: Cells): ReadonlyArray<Identifier.Identifier> =>
  row.identifier === undefined || row.identifierScheme === undefined
    ? []
    : [new Identifier.Identifier({ scheme: row.identifierScheme, value: row.identifier })];

const addressesOf = (row: Cells): ReadonlyArray<Party.AddressInput> =>
  Array.map(Option.toArray(addressOf(row)), (address) => ({
    type: row.addressType ?? "billing",
    address,
  }));

/** What duplicates of a row are looked for by. */
const draftOf = (row: Cells) => ({
  details: detailsOf(row, Option.none(), () => true),
  identifiers: identifiersOf(row),
  contactMechanisms: reachesOf(row),
});

/** Names the problems of an identifier and of an address by their columns. */
const named = Importer.atColumns({
  ...addressColumns,
  value: "identifier",
  scheme: "identifierScheme",
});

/** Changes the party that a row is, a command at a time. */
const change = Effect.fnUntraced(function* (
  id: Party.PartyId,
  row: Cells,
  { has }: { readonly has: Has<Cells> },
) {
  const service = yield* Parties.Parties;
  const party = yield* service.get(id);
  const identifiers = identifiersOf(row);
  yield* service.update(id, {
    details: detailsOf(row, Option.some(party.details), has),
    ...(Array.isReadonlyArrayNonEmpty(identifiers) && {
      identifiers: [
        ...Array.filter(party.identifiers, (each) => each.scheme !== row.identifierScheme),
        ...identifiers,
      ],
    }),
    ...(row.tags !== undefined && { tags: Array.union(party.tags, row.tags) }),
  });
  yield* Effect.forEach(
    Array.difference(row.roles ?? [], party.roles),
    (role) => service.addRole(id, role),
    { concurrency: 1, discard: true },
  );
  yield* Effect.forEach(newReaches(row, party), (reach) => service.addContactMechanism(id, reach), {
    concurrency: 1,
    discard: true,
  });
  yield* Effect.forEach(
    Array.filter(
      addressesOf(row),
      ({ type, address }) =>
        !Array.some(
          party.addresses,
          (stored) => stored.type === type && Equal.equals(stored.address, address),
        ),
    ),
    (address) => service.addAddress(id, { ...address, makeDefault: true }),
    { concurrency: 1, discard: true },
  );
});

/**
 * The tenant's organisations and people, each under the `id` that the source
 * knows it by.
 *
 * - An organisation has a `legalName`, and may have a `tradingName`. A person
 *   has a `givenName`, and may have a `familyName` and a `preferredName`.
 *   `kind`, which is `organisation` or `person`, is needed only where a row
 *   has both.
 * - `roles` and `tags` are any number of them, with semicolons between:
 *   `customer; supplier`.
 * - `identifier` is a business or tax number, and `identifierScheme` what
 *   kind: `AU.ABN`.
 * - `email`, `phone` and `website` are the ways of reaching it.
 * - `address1`, `address2`, `locality`, `subdivision`, `postcode` and `country`
 *   (`AU`) are its address, and `addressType` what that is for: `billing`,
 *   unless it says `shipping`, `registered` or `postal`.
 *   `./PartyAddressImporter` brings in more of them.
 *
 * One that was brought in before is given its new names, and its new
 * identifier in place of the one of that scheme. A new role, tag, address or
 * way of reaching it goes beside those it has, and nothing is taken away.
 *
 * One that looks like a party which is here already, but for those that the
 * same source knows by another `id`, is a problem that names the parties,
 * until `ImportJobs.choose` says whether to join it to one, add it or skip it.
 * It takes `party:list` for that, beside `party:create` and `party:update`.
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
        ...draftOf(row),
        addresses: addressesOf(row),
        roles: row.roles ?? [],
        tags: row.tags ?? [],
      }),
    ).pipe(
      Effect.map(({ id }) => id),
      named,
    ),
  match: (row) =>
    Parties.Parties.use((service) => service.findDuplicates(draftOf(row))).pipe(
      // One can't become the other.
      Effect.map((candidates) =>
        Array.filter(
          candidates,
          ({ party }) => Party.isOrganisation(party) === isOrganisation(row),
        ),
      ),
      Effect.map(Array.map(({ party }) => party.id)),
    ),
  ownCommits: "updates",
  update: (id, row, _, columns) => named(change(id, row, columns)),
});
