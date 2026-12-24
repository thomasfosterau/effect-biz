/**
 * The persistence port for opportunities, and its in-memory layer.
 *
 * `./Opportunities` is how a host uses an opportunity: a repository checks no
 * policy, and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Commands from "./internal/opportunities.js";
import { holds, type PortOf } from "./internal/service.js";
import type * as Opportunity from "./Opportunity.js";
import type * as Pipeline from "./Pipeline.js";

/** Days, both included. */
export interface Period {
  /** The first day. */
  readonly from?: CalendarDate.CalendarDate;
  /** The last day. */
  readonly to?: CalendarDate.CalendarDate;
}

/** Opportunities of a stage that nothing has happened to since a time. */
export interface Inactive {
  /** The stage. */
  readonly stageId: Pipeline.StageId;
  /** Their last activity was before this. */
  readonly before: DateTime.Utc;
}

/**
 * A query over opportunities: core's `Query` (`eq: { status, pipelineId }`,
 * `in: { stageId }`), whose `search` matches the name, and conditions of its
 * own. All must hold.
 */
export interface OpportunityQuery extends Query.Query<Opportunity.Opportunity> {
  /** Opportunities with any of these parties, as the buyer or as the contact. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Opportunities any of these staff accounts work. */
  readonly owners?: ReadonlyArray<Party.Account>;
  /** Opportunities expected to close within this period; one with no day is not. */
  readonly closing?: Period;
  /** Opportunities any of these describes. */
  readonly inactive?: ReadonlyArray<Inactive>;
}

/**
 * Whether an opportunity meets the conditions an {@link OpportunityQuery}
 * adds to core's `Query`. What every implementation's `find` must agree with.
 */
export const matches = (
  { partyId, contactId, owner, closeOn, stageId, lastActivityAt }: Opportunity.Opportunity,
  query: OpportunityQuery,
): boolean =>
  holds(Option.fromUndefinedOr(query.partyIds), (ids) =>
    Arr.some(ids, (id) => partyId === id || Option.contains(contactId, id)),
  ) &&
  holds(Option.fromUndefinedOr(query.owners), (owners) =>
    Option.exists(owner, ({ type, id }) =>
      Arr.some(owners, (each) => each.type === type && each.id === id),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.closing), ({ from, to }) =>
    Option.exists(
      closeOn,
      (day) => (from === undefined || day >= from) && (to === undefined || day <= to),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.inactive), (inactive) =>
    Arr.some(
      inactive,
      (each) => each.stageId === stageId && DateTime.isLessThan(lastActivityAt, each.before),
    ),
  );

/** The shape of {@link OpportunityRepository}. */
export interface Port extends Omit<PortOf<typeof Commands.entity>, "find"> {
  /** One page of the tenant's opportunities that match the query. */
  readonly find: (
    query: OpportunityQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Opportunity.Opportunity, Opportunity.OpportunityId>["find"]>;
}

/** The persistence port for opportunities, scoped to the current tenant. */
export class OpportunityRepository extends Context.Service<OpportunityRepository, Port>()(
  "@effect-biz-crm/OpportunityRepository/OpportunityRepository",
) {}

/** An opportunity as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of opportunities, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as OpportunityRepository from "@thomasfosterau/effect-biz-crm/OpportunityRepository";
 *
 * const program = Effect.gen(function* () {
 *   const opportunities = yield* OpportunityRepository.OpportunityRepository;
 *   return (yield* opportunities.find({ eq: { status: "open" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(OpportunityRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<OpportunityRepository> = Layer.effect(
  OpportunityRepository,
  Effect.map(Memory.makeStore<Opportunity.OpportunityId, Opportunity.Opportunity>(), (store) =>
    OpportunityRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Arr.filter(HashMap.toValues(rows), (each) => matches(each, query)),
              query,
              request,
              { searchable: ["name"] },
            ),
          ),
        ),
    }),
  ),
);
