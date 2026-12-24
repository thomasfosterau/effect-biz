/**
 * The persistence port for activities, and its in-memory layer.
 *
 * `./Activities` is how a host uses an activity: a repository checks no
 * policy, and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Activity from "./Activity.js";
import * as Commands from "./internal/activities.js";
import { holds, type PortOf } from "./internal/service.js";

/**
 * A query over activities: core's `Query` (`eq: { status }`, `in: { type }`,
 * `range` and `sort` by `at`), and conditions of its own. All must hold.
 */
export interface ActivityQuery extends Query.Query<Activity.Activity> {
  /** Activities with any of these parties. */
  readonly partyIds?: ReadonlyArray<Party.PartyId>;
  /** Activities this staff account is to do. */
  readonly assignee?: Party.Account;
  /** Activities about this record. */
  readonly relatedTo?: TimelineSource.RecordRef;
  /** Activities due before this time; one that is never due is not. */
  readonly dueBefore?: DateTime.Utc;
  /** Activities whose reminder is to be raised by this time. */
  readonly remindBy?: DateTime.Utc;
}

/**
 * Whether an activity meets the conditions an {@link ActivityQuery} adds to
 * core's `Query`. What every implementation's `find` must agree with.
 */
export const matches = (activity: Activity.Activity, query: ActivityQuery): boolean =>
  holds(Option.fromUndefinedOr(query.partyIds), (ids) =>
    Arr.some(activity.partyIds, (id) => ids.includes(id)),
  ) &&
  holds(Option.fromUndefinedOr(query.assignee), ({ type, id }) =>
    Option.exists(activity.assignee, (each) => each.type === type && each.id === id),
  ) &&
  holds(Option.fromUndefinedOr(query.relatedTo), (record) =>
    Arr.some(activity.relatedTo, (each) => TimelineSource.isSameRecord(each, record)),
  ) &&
  holds(Option.fromUndefinedOr(query.dueBefore), (time) =>
    Option.exists(activity.dueAt, DateTime.isLessThan(time)),
  ) &&
  holds(Option.fromUndefinedOr(query.remindBy), (time) =>
    Option.exists(activity.remindAt, DateTime.isLessThanOrEqualTo(time)),
  );

/** The shape of {@link ActivityRepository}. */
export interface Port extends Omit<PortOf<typeof Commands.entity>, "find"> {
  /** One page of the tenant's activities that match the query. */
  readonly find: (
    query: ActivityQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Activity.Activity, Activity.ActivityId>["find"]>;
}

/** The persistence port for activities, scoped to the current tenant. */
export class ActivityRepository extends Context.Service<ActivityRepository, Port>()(
  "@effect-biz-crm/ActivityRepository/ActivityRepository",
) {}

/** An activity as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of activities, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ActivityRepository from "@thomasfosterau/effect-biz-crm/ActivityRepository";
 *
 * const program = Effect.gen(function* () {
 *   const activities = yield* ActivityRepository.ActivityRepository;
 *   return (yield* activities.find({ eq: { status: "planned" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ActivityRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ActivityRepository> = Layer.effect(
  ActivityRepository,
  Effect.map(Memory.makeStore<Activity.ActivityId, Activity.Activity>(), (store) =>
    ActivityRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Arr.filter(HashMap.toValues(rows), (activity) => matches(activity, query)),
              query,
              request,
            ),
          ),
        ),
    }),
  ),
);
