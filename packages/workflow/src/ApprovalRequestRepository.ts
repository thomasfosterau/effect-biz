/**
 * The persistence port for approval requests, and its in-memory layer.
 *
 * `./Approvals` is how a host uses a request: a repository checks no
 * permission, and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import type * as EntityRef from "@thomasfosterau/effect-biz/EntityRef";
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
import * as Option from "effect/Option";
import type * as Account from "./Account.js";
import * as ApprovalRequest from "./ApprovalRequest.js";
import * as Commands from "./internal/approvalRequests.js";
import { holds, type PortOf } from "./internal/service.js";

/**
 * A query over requests: core's `Query` (`eq: { status }`, `range` and `sort`
 * by `requestedAt`), and conditions of its own. All must hold.
 */
export interface RequestQuery extends Query.Query<ApprovalRequest.Request> {
  /** Requests about this document. */
  readonly document?: EntityRef.EntityRef;
  /** Requests this account made. */
  readonly requestedBy?: Account.Account;
  /** Requests that wait for any of these accounts (`ApprovalRequest.waitingOn`). */
  readonly waitingOn?: ReadonlyArray<Account.Account>;
}

/**
 * Whether a request meets the conditions a {@link RequestQuery} adds to
 * core's `Query`. What every implementation's `find` must agree with.
 */
export const matches = (request: ApprovalRequest.Request, query: RequestQuery): boolean =>
  holds(
    Option.fromUndefinedOr(query.document),
    ({ entityKind, entityId }) =>
      request.document.entityKind === entityKind && request.document.entityId === entityId,
  ) &&
  holds(Option.fromUndefinedOr(query.requestedBy), (account) =>
    Eq.equals(request.requestedBy, account),
  ) &&
  holds(Option.fromUndefinedOr(query.waitingOn), (accounts) =>
    Arr.some(ApprovalRequest.waitingOn(request), (account) => Arr.contains(accounts, account)),
  );

/** The shape of {@link ApprovalRequestRepository}. */
export interface Port extends Omit<PortOf<typeof Commands.entity>, "find"> {
  /** One page of the tenant's requests that match the query. */
  readonly find: (
    query: RequestQuery,
    request?: Page.Request,
  ) => ReturnType<Repository.Port<ApprovalRequest.Request, ApprovalRequest.RequestId>["find"]>;
}

/** The persistence port for requests, scoped to the current tenant. */
export class ApprovalRequestRepository extends Context.Service<ApprovalRequestRepository, Port>()(
  "@effect-biz/workflow/ApprovalRequestRepository",
) {}

/** A request as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of requests, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ApprovalRequestRepository from "@thomasfosterau/effect-biz-workflow/ApprovalRequestRepository";
 *
 * const program = Effect.gen(function* () {
 *   const requests = yield* ApprovalRequestRepository.ApprovalRequestRepository;
 *   return (yield* requests.find({ waitingOn: [{ type: "User", id: "kim" }] })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ApprovalRequestRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ApprovalRequestRepository> = Layer.effect(
  ApprovalRequestRepository,
  Effect.map(Memory.makeStore<ApprovalRequest.RequestId, ApprovalRequest.Request>(), (store) =>
    ApprovalRequestRepository.of({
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
