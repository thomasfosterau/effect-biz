/**
 * The persistence port for parties, and its in-memory layer.
 *
 * {@link PartyRepository} is a conventional `Repository.Port` whose `find`
 * takes a {@link PartyQuery}, plus the `execute` that runs a party's own
 * commands. `./Parties` is how a host changes a party: a repository checks no
 * policy and records no event for its plain writes.
 *
 * See {@link matches} for an example.
 *
 * @module
 */

import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Commands from "./internal/commands.js";
import type * as Party from "./Party.js";

/**
 * A query over parties: core's `Query`, whose `search` matches any of a
 * party's names, and conditions on what a party holds. All must hold.
 */
export interface PartyQuery extends Query.Query<Party.Party> {
  /** Organisations or people only. */
  readonly kind?: Party.Kind;
  /** Parties that play this role. */
  readonly role?: string;
  /** Parties with this tag. */
  readonly tag?: string;
  /** The party with this identifier, in its stored form. */
  readonly identifier?: Pick<Identifier.Identifier, "scheme" | "value">;
  /** Parties with this email address, in any case. */
  readonly email?: string;
  /** Parties that hold a relationship to this one: an organisation's contacts. */
  readonly relatedTo?: Party.PartyId;
  /** The party this account is linked to. */
  readonly account?: Party.Account;
  /** Parties with this phone number, compared by {@link phoneKey}. */
  readonly phone?: string;
  /** The parties merged into this one, which no other query returns. */
  readonly mergedInto?: Party.PartyId;
}

/**
 * What two phone numbers are compared by: the last eight digits before any
 * extension, so that a number written with its country code and one without
 * meet. Two different numbers can share it.
 */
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

/** Whether every condition given holds of its value. */
const holds = <A>(condition: Option.Option<A>, test: (value: A) => boolean): boolean =>
  Option.match(condition, { onNone: () => true, onSome: test });

/**
 * Whether a party meets the conditions a {@link PartyQuery} adds to core's
 * `Query`, and its `search`. What every implementation's `find` must agree
 * with.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Party from "@thomasfosterau/effect-biz-party/Party";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 *
 * const party = new Party.Party({
 *   id: Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   displayName: "Example",
 *   details: new Party.Organisation({ legalName: "Example Pty Ltd", tradingNames: [] }),
 *   roles: ["customer"],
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
 * console.log(PartyRepository.matches(party, { role: "customer", search: "pty" })); // true
 * console.log(PartyRepository.matches(party, { kind: "Person" })); // false
 * ```
 */
export const matches = (party: Party.Party, query: PartyQuery): boolean =>
  Eq.equals(party.mergedInto, Option.fromUndefinedOr(query.mergedInto)) &&
  holds(Option.fromUndefinedOr(query.kind), (kind) => party.details._tag === kind) &&
  holds(Option.fromUndefinedOr(query.role), (role) => party.roles.includes(role)) &&
  holds(Option.fromUndefinedOr(query.tag), (tag) => party.tags.includes(tag)) &&
  holds(Option.fromUndefinedOr(query.identifier), ({ scheme, value }) =>
    Arr.some(party.identifiers, (each) => each.scheme === scheme && each.value === value),
  ) &&
  holds(Option.fromUndefinedOr(query.email?.trim().toLowerCase()), (email) =>
    Arr.some(
      party.contactMechanisms,
      ({ kind, value }) => kind === "email" && value.toLowerCase() === email,
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.phone), (phone) =>
    Arr.some(
      party.contactMechanisms,
      ({ kind, value }) => kind === "phone" && phoneKey(value) === phoneKey(phone),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.relatedTo), (id) =>
    Arr.some(party.relationships, ({ partyId }) => partyId === id),
  ) &&
  holds(Option.fromUndefinedOr(query.account), ({ type, id }) =>
    Arr.some(party.accounts, (each) => each.type === type && each.id === id),
  ) &&
  holds(Option.fromUndefinedOr(query.search?.trim().toLowerCase()), (text) =>
    Arr.some(namesOf(party), (name) => name.toLowerCase().includes(text)),
  );

/** The writes of a party's repository, its own commands included. */
type Writes =
  typeof Commands.entity extends Entity.Entity<infer A, infer K, infer T, infer Event>
    ? Entity.Repository<A, K, T, Event>
    : never;

/** The shape of {@link PartyRepository}. */
export interface Port
  extends Omit<Repository.Port<Party.Party, Party.PartyId>, "find" | keyof Writes>, Writes {
  /** One page of the tenant's parties that match the query. */
  readonly find: (
    query: PartyQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Party.Party, Party.PartyId>["find"]>;
}

/** The persistence port for parties, scoped to the current tenant. */
export class PartyRepository extends Context.Service<PartyRepository, Port>()(
  "@effect-biz-party/PartyRepository/PartyRepository",
) {}

/** A party as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/** An in-memory {@link PartyRepository} over core's `Memory`, for tests and embedded hosts. */
export const layerMemory: Layer.Layer<PartyRepository> = Layer.effect(
  PartyRepository,
  Effect.map(Memory.makeStore<Party.PartyId, Party.Party>(), (store) =>
    PartyRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Arr.filter(HashMap.toValues(rows), (party) => matches(party, query)),
              // `matches` has searched every name already.
              Struct.omit(query, ["search"]),
              request,
            ),
          ),
        ),
    }),
  ),
);
