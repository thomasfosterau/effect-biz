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

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Commands from "./internal/commands.js";
import * as Lookups from "./internal/lookups.js";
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
export const phoneKey: (phone: string) => string = Lookups.phoneKey;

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
export const matches = (party: Party.Party, query: PartyQuery): boolean => {
  const held = Lookups.lookupsOf(party);
  return (
    (query.mergedInto !== undefined || Option.isNone(party.mergedInto)) &&
    (query.kind === undefined || party.details._tag === query.kind) &&
    Arr.every(Lookups.conditionsOf(query), (condition) =>
      Arr.some(held, (each) => Lookups.isSame(each, condition)),
    ) &&
    Option.match(Lookups.searchOf(query), {
      onNone: () => true,
      onSome: (text) =>
        Arr.some(held, ({ kind, value }) => kind === "name" && value.includes(text)),
    })
  );
};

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

/**
 * The party with this id, or the one it ended up merged into, however many
 * merges ago: the id a module stores, and moves its own data to on
 * `party.merged`. It checks no policy; `Parties.get` does the same for a
 * caller.
 */
export const survivorOf = (
  parties: Port,
  id: Party.PartyId,
): Effect.Effect<Party.Party, BizError.NotFound | BizError.Unavailable, Tenancy.TenantContext> =>
  Effect.flatMap(parties.get(id), (party) =>
    Option.match(party.mergedInto, {
      onNone: () => Effect.succeed(party),
      onSome: (next) => survivorOf(parties, next),
    }),
  );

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
