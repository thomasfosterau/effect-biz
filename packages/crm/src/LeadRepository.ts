/**
 * The persistence port for leads, and its in-memory layer.
 *
 * `./Leads` is how a host uses a lead: a repository checks no policy, and its
 * plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Commands from "./internal/leads.js";
import * as Lead from "./Lead.js";

/**
 * A query over leads: core's `Query` (`eq: { status }`, `sort` by `score`),
 * whose `search` matches the names of the person and the organisation, and
 * conditions of its own. All must hold.
 */
export interface LeadQuery extends Query.Query<Lead.Lead> {
  /** Leads with this email address, in any case. */
  readonly email?: string;
  /** Leads with this phone number, compared by `PartyRepository.phoneKey`. */
  readonly phone?: string;
  /** Leads this staff account follows up. */
  readonly owner?: Party.Account;
  /** Leads that became this party, as the customer or as the contact. */
  readonly party?: Party.PartyId;
  /** Only leads still being worked, or only those that are not. */
  readonly isOpen?: boolean;
}

/** Whether every condition given holds of its value. */
const holds = <A>(condition: Option.Option<A>, test: (value: A) => boolean): boolean =>
  Option.match(condition, { onNone: () => true, onSome: test });

/** What two email addresses are compared by. */
export const emailKey = (email: string): string => email.trim().toLowerCase();

/** What `search` looks in: a lead's names, in lower case. */
export const searchText = ({ person, organisationName }: Lead.Lead): string =>
  [
    ...Arr.flatMap(Option.toArray(person), ({ givenName, familyName }) => [
      [givenName, ...Option.toArray(familyName)].join(" "),
    ]),
    ...Option.toArray(organisationName),
  ]
    .join("\n")
    .toLowerCase();

/**
 * Whether a lead meets the conditions a {@link LeadQuery} adds to core's
 * `Query`, and its `search`. What every implementation's `find` must agree with.
 */
export const matches = (lead: Lead.Lead, query: LeadQuery): boolean =>
  searchText(lead).includes((query.search ?? "").trim().toLowerCase()) &&
  holds(Option.fromUndefinedOr(query.email), (email) =>
    Option.exists(lead.email, (each) => emailKey(each) === emailKey(email)),
  ) &&
  holds(Option.fromUndefinedOr(query.phone), (phone) =>
    Option.exists(
      lead.phone,
      (each) => PartyRepository.phoneKey(each) === PartyRepository.phoneKey(phone),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.owner), ({ type, id }) =>
    Option.exists(lead.owner, (each) => each.type === type && each.id === id),
  ) &&
  holds(Option.fromUndefinedOr(query.party), (id) =>
    Option.exists(
      lead.conversion,
      ({ partyId, contactId }) => partyId === id || Option.contains(contactId, id),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.isOpen), (isOpen) => Lead.isOpen(lead) === isOpen);

/** The writes of a lead's repository, its own commands included. */
type Writes =
  typeof Commands.entity extends Entity.Entity<infer A, infer K, infer T, infer Event>
    ? Entity.Repository<A, K, T, Event>
    : never;

/** The shape of {@link LeadRepository}. */
export interface Port
  extends Omit<Repository.Port<Lead.Lead, Lead.LeadId>, "find" | keyof Writes>, Writes {
  /** One page of the tenant's leads that match the query. */
  readonly find: (
    query: LeadQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Lead.Lead, Lead.LeadId>["find"]>;
}

/** The persistence port for leads, scoped to the current tenant. */
export class LeadRepository extends Context.Service<LeadRepository, Port>()(
  "@effect-biz-crm/LeadRepository/LeadRepository",
) {}

/** A lead as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of leads, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as LeadRepository from "@thomasfosterau/effect-biz-crm/LeadRepository";
 *
 * const program = Effect.gen(function* () {
 *   const leads = yield* LeadRepository.LeadRepository;
 *   return (yield* leads.find({ isOpen: true })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(LeadRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<LeadRepository> = Layer.effect(
  LeadRepository,
  Effect.map(Memory.makeStore<Lead.LeadId, Lead.Lead>(), (store) =>
    LeadRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Arr.filter(HashMap.toValues(rows), (lead) => matches(lead, query)),
              Struct.omit(query, ["search"]),
              request,
            ),
          ),
        ),
    }),
  ),
);
