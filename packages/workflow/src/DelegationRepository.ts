/**
 * The persistence port for delegations, and its in-memory layer.
 *
 * `./Delegations` is how a host uses a delegation: a repository checks no
 * permission, and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Memory from "@thomasfosterau/effect-biz/Memory";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Account from "./Account.js";
import * as Delegation from "./Delegation.js";
import * as Commands from "./internal/delegations.js";
import { holds, type PortOf } from "./internal/service.js";

/** A query over delegations: core's `Query` (`sort` by `startsAt`), and conditions of its own. All must hold. */
export interface DelegationQuery extends Query.Query<Delegation.Delegation> {
  /** Delegations of this approver's. */
  readonly from?: Account.Account;
  /** Delegations to this account. */
  readonly to?: Account.Account;
  /** Delegations that hold at this time (`Delegation.isActive`). */
  readonly activeAt?: DateTime.Utc;
}

/**
 * Whether a delegation meets the conditions a {@link DelegationQuery} adds to
 * core's `Query`. What every implementation's `find` must agree with.
 */
export const matches = (delegation: Delegation.Delegation, query: DelegationQuery): boolean =>
  holds(Option.fromUndefinedOr(query.from), (account) => Eq.equals(delegation.from, account)) &&
  holds(Option.fromUndefinedOr(query.to), (account) => Eq.equals(delegation.to, account)) &&
  holds(Option.fromUndefinedOr(query.activeAt), (at) => Delegation.isActive(delegation, at));

/** The shape of {@link DelegationRepository}. */
export interface Port extends Omit<PortOf<typeof Commands.entity>, "find"> {
  /** One page of the tenant's delegations that match the query. */
  readonly find: (
    query: DelegationQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<Delegation.Delegation, Delegation.DelegationId>["find"]>;
}

/** The persistence port for delegations, scoped to the current tenant. */
export class DelegationRepository extends Context.Service<DelegationRepository, Port>()(
  "@effect-biz/workflow/DelegationRepository",
) {}

/** A delegation as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of delegations, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as DelegationRepository from "@thomasfosterau/effect-biz-workflow/DelegationRepository";
 *
 * const program = Effect.gen(function* () {
 *   const delegations = yield* DelegationRepository.DelegationRepository;
 *   return (yield* delegations.find({ to: { type: "User", id: "lee" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(DelegationRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<DelegationRepository> = Layer.effect(
  DelegationRepository,
  Effect.map(Memory.makeStore<Delegation.DelegationId, Delegation.Delegation>(), (store) =>
    DelegationRepository.of({
      ...Memory.repository(store, entity),
      find: (query, request) =>
        Effect.flatMap(Memory.rows(store), (rows) =>
          Effect.fromResult(
            Query.run(
              Arr.filter(HashMap.toValues(rows), (each) => matches(each, query)),
              query,
              request,
            ),
          ),
        ),
    }),
  ),
);
