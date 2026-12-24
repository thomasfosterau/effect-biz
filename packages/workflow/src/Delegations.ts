/**
 * The delegation service: letting somebody answer for an approver who is
 * away.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./ApprovalEvent`)
 * in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as ApprovalPolicies from "./ApprovalPolicies.js";
import * as ApprovalEvent from "./ApprovalEvent.js";
import * as Delegation from "./Delegation.js";
import * as DelegationRepository from "./DelegationRepository.js";
import * as Commands from "./internal/delegations.js";
import { authorizing, caller, validated } from "./internal/service.js";

/** The verbs of {@link actions}: `delegate` is for one's own approvals, `manage` for anybody's. */
export type Verb = "delegate" | "manage" | "list";

/** The actions this service authorises, on `ApprovalDelegation::"<id>"` or `ApprovalDelegation::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"approval-delegation", Verb> =
  Authorization.catalogue({
    resource: "approval-delegation",
    entityType: Delegation.ENTITY,
    verbs: ["delegate", "manage", "list"],
  });

/** The delegation service's shape. */
export interface Service {
  /**
   * Lets an account answer for an approver, from now or `startsAt`. It takes
   * `delegate` for the caller's own approvals, and `manage` for another's.
   * The delegate needs `approval-request:decide` of their own, and what is
   * delegated to them they can't delegate on.
   */
  readonly create: (
    input: Delegation.CreateInput,
  ) => Effect.Effect<
    Delegation.Delegation,
    | BizError.Forbidden
    | BizError.Unavailable
    | BizError.ValidationError
    | BizError.ConcurrencyConflict,
    ApprovalPolicies.CallContext
  >;
  /** Ends a delegation now; one that is over stays as it is. It takes what `create` does. */
  readonly end: (
    id: Delegation.DelegationId,
    version?: number,
  ) => Effect.Effect<
    Delegation.Delegation,
    ApprovalPolicies.CommandError,
    ApprovalPolicies.CallContext
  >;
  /** One page of the tenant's delegations that match. */
  readonly find: (
    query: DelegationRepository.DelegationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Delegation.Delegation>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    ApprovalPolicies.CallContext
  >;
}

/**
 * The delegation service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Delegations extends Context.Service<Delegations, Service>()(
  "@effect-biz/workflow/Delegations",
) {}

const dependencies = Effect.all(
  {
    delegations: Effect.service(DelegationRepository.DelegationRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

/** Refuses a delegation to oneself, and one that is over before it begins. */
const check = ({
  from,
  to,
  startsAt,
  endsAt,
}: Pick<Delegation.Delegation, "from" | "to" | "startsAt" | "endsAt">) => {
  if (Eq.equals(from, to)) {
    return Effect.fail(BizError.invalid(["to"], "Nobody answers for themselves"));
  }
  return Option.exists(endsAt, DateTime.isLessThanOrEqualTo(startsAt))
    ? Effect.fail(BizError.invalid(["endsAt"], "It must end after it starts"))
    : Effect.void;
};

const serviceOf = ({
  delegations,
  unitOfWork,
  recorder,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  const authorizeFor = Effect.fnUntraced(function* (
    from: Delegation.Delegation["from"],
    id: string,
  ) {
    yield* authorize(Eq.equals(from, yield* caller) ? "delegate" : "manage", id);
  });

  return {
    create: Effect.fn("Delegations.create")(function* (raw) {
      const input = yield* validated(Delegation.CreateInput, raw);
      const from = input.from ?? (yield* caller);
      yield* authorizeFor(from, "*");
      const fields = {
        from,
        to: input.to,
        startsAt: input.startsAt ?? (yield* DateTime.now),
        endsAt: Option.fromUndefinedOr(input.endsAt),
      };
      yield* check(fields);
      const delegation = new Delegation.Delegation({
        ...fields,
        id: yield* Effect.provideService(Id.generate(Delegation.DelegationId), Id.IdGenerator, ids),
        audit: yield* Audit.created,
      });
      const { id, audit } = delegation;
      yield* UnitOfWork.within(
        unitOfWork,
        Effect.andThen(
          delegations.insert(delegation),
          recorder.record(
            ApprovalEvent.Delegated.of({
              aggregate: { kind: Delegation.ENTITY, id, version: audit.version },
              payload: { delegationId: id, from, to: input.to },
            }),
          ),
        ),
      ).pipe(Effect.catchTag("AlreadyExists", Effect.die));
      return delegation;
    }),
    end: Effect.fn("Delegations.end")(function* (id, version) {
      const { from } = yield* delegations.get(id);
      yield* authorizeFor(from, id);
      const command = new Commands.End({ now: yield* DateTime.now });
      return yield* UnitOfWork.within(
        unitOfWork,
        delegations.execute(Commands.aggregate, id, command, version),
      ).pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );
    }),
    find: Effect.fn("Delegations.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* delegations.find(query, request);
    }),
  };
};

/**
 * The {@link Delegations} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as DelegationRepository from "@thomasfosterau/effect-biz-workflow/DelegationRepository";
 * import * as Delegations from "@thomasfosterau/effect-biz-workflow/Delegations";
 *
 * const program = Effect.gen(function* () {
 *   const delegations = yield* Delegations.Delegations;
 *   const { from, to } = yield* delegations.create({ to: { type: "User", id: "lee" } });
 *   return `${to.id} answers for ${from.id}`;
 * });
 *
 * const layer = Delegations.layer.pipe(
 *   Layer.provide([
 *     DelegationRepository.layerMemory,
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
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "kim")),
 *   ),
 * ).then(console.log); // "lee answers for kim"
 * ```
 */
export const layer: Layer.Layer<
  Delegations,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Delegations, Effect.map(dependencies, serviceOf));
