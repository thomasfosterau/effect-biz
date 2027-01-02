/**
 * Brings parties' addresses in from a file.
 *
 * See {@link addresses} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Country from "../Country.js";
import * as Importer from "../imports/Importer.js";
import {
  addressColumns,
  AddressCells,
  atColumns,
  type Has,
  toAddress,
} from "./internal/importing.js";
import * as Parties from "./Parties.js";
import * as Party from "./Party.js";
import * as PartyImporter from "./PartyImporter.js";

/** What {@link addresses} is known by. */
export const NAME = "party.addresses";

const Row = Schema.Struct({
  id: Schema.NonEmptyString,
  party: Schema.NonEmptyString,
  type: Schema.optionalKey(Party.AddressType),
  label: Party.AddressInput.fields.label,
  isDefault: Schema.optionalKey(Importer.YesOrNo),
  ...AddressCells.fields,
  address1: Schema.requiredKey(AddressCells.fields.address1),
  country: Country.CountryCode,
});

type Row = typeof Row.Type;

/** What a row says of an address, over what it was where the file has no column for that. */
const inputOf = (
  row: Row,
  before: Option.Option<Party.PartyAddress>,
  has: Has<Row>,
): Party.AddressInput => {
  const label = has("label")
    ? Option.fromUndefinedOr(row.label)
    : Option.flatMap(before, (stored) => stored.label);
  return {
    type:
      row.type ??
      Option.match(
        Option.filter(before, () => !has("type")),
        { onNone: () => "shipping" as const, onSome: ({ type }) => type },
      ),
    address: toAddress(row),
    ...Record.getSomes({ label }),
    makeDefault: row.isDefault === true,
  };
};

const named = atColumns(addressColumns);

/**
 * More addresses of the parties that `./PartyImporter` brought in, each under
 * an `id` of its own, which may be its `party`'s where each has one.
 *
 * - `address1` and `country` (`AU`) are needed; `address2`, `locality`,
 *   `subdivision` and `postcode` are as its country has them.
 * - `type` is `shipping` unless it says `billing`, `registered` or `postal`.
 * - `label` tells it from the others: `Warehouse`.
 * - `isDefault` is `yes` for the one to use of its type. The first is without it.
 *
 * A row that changed replaces the address. That takes `party:read` and
 * `party:update`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as PartyAddressImporter from "@thomasfosterau/effect-biz/party/PartyAddressImporter";
 *
 * // Give it to `Importer.layer`, beside `PartyImporter.parties`.
 * console.log(Effect.isEffect(PartyAddressImporter.addresses)); // true
 * ```
 */
export const addresses: Effect.Effect<Importer.Importer, never, Parties.Parties> = Importer.make({
  name: NAME,
  entity: "PartyAddress",
  id: Party.PartyAddressId,
  scope: "tenant",
  row: Row,
  key: ["id"],
  references: Schema.Struct({
    party: Importer.requiredReference(PartyImporter.NAME, Party.PartyId),
  }),
  create: Effect.fnUntraced(function* (row, { party }) {
    const service = yield* Parties.Parties;
    const stored = yield* named(
      service.addAddress(
        party,
        inputOf(row, Option.none(), () => true),
      ),
    );
    // It was added to the end.
    return yield* Effect.orDie(
      Effect.fromOption(Array.last(Array.map(stored.addresses, ({ id }) => id))),
    );
  }),
  update: Effect.fnUntraced(function* (id, row, { party }, { has }) {
    const service = yield* Parties.Parties;
    const { addresses: stored } = yield* service.get(party);
    const before = Array.findFirst(stored, (each) => each.id === id);
    yield* named(service.updateAddress(party, id, inputOf(row, before, has)));
  }),
});
