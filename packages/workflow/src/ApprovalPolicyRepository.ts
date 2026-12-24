/**
 * The persistence port for approval policies, and its in-memory layer.
 *
 * `./ApprovalPolicies` is how a host uses a policy: a repository checks no
 * permission, and its plain writes record no event.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Memory from "@thomasfosterau/effect-biz/Memory";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as ApprovalPolicy from "./ApprovalPolicy.js";
import * as Commands from "./internal/approvalPolicies.js";
import type { PortOf } from "./internal/service.js";

/** The shape of {@link ApprovalPolicyRepository}: its `find` is by company and document type. */
export type Port = PortOf<typeof Commands.entity>;

/** The persistence port for policies, scoped to the current tenant. */
export class ApprovalPolicyRepository extends Context.Service<ApprovalPolicyRepository, Port>()(
  "@effect-biz/workflow/ApprovalPolicyRepository",
) {}

/** A policy as an effect-domain type and aggregate, for the layers that store it. */
export const entity = Commands.entity;

/**
 * An in-memory repository of policies, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as ApprovalPolicyRepository from "@thomasfosterau/effect-biz-workflow/ApprovalPolicyRepository";
 *
 * const program = Effect.gen(function* () {
 *   const policies = yield* ApprovalPolicyRepository.ApprovalPolicyRepository;
 *   return (yield* policies.find({ eq: { documentType: "PurchaseOrder" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(ApprovalPolicyRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<ApprovalPolicyRepository> = Layer.effect(
  ApprovalPolicyRepository,
  Effect.map(Memory.makeStore<ApprovalPolicy.PolicyId, ApprovalPolicy.Policy>(), (store) =>
    ApprovalPolicyRepository.of(Memory.repository(store, entity)),
  ),
);
