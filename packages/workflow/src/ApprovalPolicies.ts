/**
 * The approval policy service: saying which documents of a company need
 * approval, and whose.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./ApprovalEvent`)
 * in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ApprovalEvent from "./ApprovalEvent.js";
import * as ApprovalPolicy from "./ApprovalPolicy.js";
import * as ApprovalPolicyRepository from "./ApprovalPolicyRepository.js";
import * as Commands from "./internal/approvalPolicies.js";
import { authorizing, refuse, validated } from "./internal/service.js";

/** What every call of this package's services needs: whose data it is about, and who makes it. */
export type CallContext =
  | Tenancy.TenantContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** What entering something new fails with. */
export type CreateError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.ConcurrencyConflict
  | BizError.BusinessRuleViolation;

/** What a command on something stored fails with. */
export type CommandError = CreateError | BizError.NotFound | BizError.InvalidTransition;

/** The verbs of {@link actions}. */
export type Verb = "create" | "read" | "list" | "update" | "archive" | "restore";

/** The actions this service authorises, on `ApprovalPolicy::"<id>"` or `ApprovalPolicy::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"approval-policy", Verb> = Authorization.catalogue({
  resource: "approval-policy",
  entityType: ApprovalPolicy.ENTITY,
  verbs: ["create", "read", "list", "update", "archive", "restore"],
});

/** The policy service's shape. */
export interface Service {
  /**
   * Creates a policy for the current company. It has one for each type of
   * document (`approval.policy-exists`).
   */
  readonly create: (
    input: ApprovalPolicy.CreateInput,
  ) => Effect.Effect<ApprovalPolicy.Policy, CreateError, CallContext | Tenancy.CompanyContext>;
  /** The policy with this id, archived or not. */
  readonly get: (
    id: ApprovalPolicy.PolicyId,
  ) => Effect.Effect<
    ApprovalPolicy.Policy,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /** One page of the tenant's policies: `eq: { companyId }` for a company's. */
  readonly find: (
    query: Query.Query<ApprovalPolicy.Policy>,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<ApprovalPolicy.Policy>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /** Changes the policy, for the requests that come after. */
  readonly update: (
    id: ApprovalPolicy.PolicyId,
    input: ApprovalPolicy.UpdateInput,
    version?: number,
  ) => Effect.Effect<ApprovalPolicy.Policy, CommandError, CallContext>;
  /**
   * Archives the policy. Its type of document can't be submitted until there
   * is another; what waits for approval goes on.
   */
  readonly archive: (
    id: ApprovalPolicy.PolicyId,
    version?: number,
  ) => Effect.Effect<ApprovalPolicy.Policy, CommandError, CallContext>;
  /** Restores an archived policy, unless another took its place (`approval.policy-exists`). */
  readonly restore: (
    id: ApprovalPolicy.PolicyId,
    version?: number,
  ) => Effect.Effect<ApprovalPolicy.Policy, CommandError, CallContext>;
}

/**
 * The policy service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class ApprovalPolicies extends Context.Service<ApprovalPolicies, Service>()(
  "@effect-biz/workflow/ApprovalPolicies",
) {}

const dependencies = Effect.all(
  {
    policies: Effect.service(ApprovalPolicyRepository.ApprovalPolicyRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const serviceOf = ({
  policies,
  unitOfWork,
  recorder,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  const record = (
    event:
      | typeof ApprovalEvent.PolicyCreated
      | typeof ApprovalEvent.PolicyArchived
      | typeof ApprovalEvent.PolicyRestored,
    { id, companyId, documentType, audit }: ApprovalPolicy.Policy,
  ) =>
    recorder.record(
      event.of({
        aggregate: { kind: ApprovalPolicy.ENTITY, id, version: audit.version },
        payload: { policyId: id, companyId, documentType },
      }),
    );

  /** Refuses a second policy for a company's documents of one type. */
  const checkAlone = ({
    companyId,
    documentType,
  }: Pick<ApprovalPolicy.Policy, "companyId" | "documentType">) =>
    policies
      .find({ eq: { companyId, documentType } }, { limit: 1 })
      .pipe(
        Effect.flatMap(({ items }) =>
          Arr.isReadonlyArrayEmpty(items)
            ? Effect.void
            : refuse(
                "approval.policy-exists",
                `The company has a policy for ${documentType} already`,
              ),
        ),
      );

  return {
    create: Effect.fn("ApprovalPolicies.create")(function* (raw) {
      const input = yield* validated(ApprovalPolicy.CreateInput, raw);
      yield* authorize("create", "*");
      const policy = new ApprovalPolicy.Policy({
        id: yield* Effect.provideService(Id.generate(ApprovalPolicy.PolicyId), Id.IdGenerator, ids),
        companyId: yield* Tenancy.currentCompany,
        documentType: input.documentType,
        rules: input.rules,
        allowsSelfApproval: input.allowsSelfApproval ?? false,
        audit: yield* Audit.created,
      });
      yield* transact(
        Effect.gen(function* () {
          yield* checkAlone(policy);
          yield* policies.insert(policy);
          yield* record(ApprovalEvent.PolicyCreated, policy);
        }),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
      return policy;
    }),
    get: Effect.fn("ApprovalPolicies.get")(function* (id) {
      yield* authorize("read", id);
      return yield* policies.get(id);
    }),
    find: Effect.fn("ApprovalPolicies.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* policies.find(query, request);
    }),
    update: Effect.fn("ApprovalPolicies.update")(function* (id, raw, version) {
      const input = yield* validated(ApprovalPolicy.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* transact(
        policies.execute(Commands.aggregate, id, new Commands.Update({ input }), version),
      ).pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );
    }),
    archive: Effect.fn("ApprovalPolicies.archive")(function* (id, version) {
      yield* authorize("archive", id);
      return yield* transact(
        Effect.gen(function* () {
          const current = version ?? (yield* policies.get(id)).audit.version;
          const policy = yield* policies.archive(id, current);
          yield* record(ApprovalEvent.PolicyArchived, policy);
          return policy;
        }),
      );
    }),
    restore: Effect.fn("ApprovalPolicies.restore")(function* (id, version) {
      yield* authorize("restore", id);
      return yield* transact(
        Effect.gen(function* () {
          const held = yield* policies.get(id);
          const policy = yield* policies.restore(id, version ?? held.audit.version);
          yield* checkAlone(held);
          yield* record(ApprovalEvent.PolicyRestored, policy);
          return policy;
        }),
      );
    }),
  };
};

/**
 * The {@link ApprovalPolicies} service.
 *
 * @example
 * ```ts
 * import { Duration, Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as ApprovalPolicies from "@thomasfosterau/effect-biz-workflow/ApprovalPolicies";
 * import * as ApprovalPolicyRepository from "@thomasfosterau/effect-biz-workflow/ApprovalPolicyRepository";
 *
 * const below = Decimal.make("1000");
 *
 * const program = Effect.gen(function* () {
 *   const policies = yield* ApprovalPolicies.ApprovalPolicies;
 *   const { rules } = yield* policies.create({
 *     documentType: "PurchaseOrder",
 *     rules: [
 *       { name: "small", when: { amount: { currency: Currency.make("AUD"), below } }, steps: [] },
 *       {
 *         name: "the rest",
 *         steps: [
 *           {
 *             name: "Manager",
 *             approvers: { kind: "manager" },
 *             escalation: { after: Duration.days(3), to: [{ type: "User", id: "cfo" }] },
 *           },
 *         ],
 *       },
 *     ],
 *   });
 *   return rules.map(({ name }) => name);
 * });
 *
 * const layer = ApprovalPolicies.layer.pipe(
 *   Layer.provide([
 *     ApprovalPolicyRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // [ "small", "the rest" ]
 * ```
 */
export const layer: Layer.Layer<
  ApprovalPolicies,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(ApprovalPolicies, Effect.map(dependencies, serviceOf));
