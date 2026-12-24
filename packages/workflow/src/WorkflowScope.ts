/**
 * Whose behalf a workflow runs on: the tenant, the company, the actor and the
 * event that started it, carried in the workflow's payload.
 *
 * A workflow outlives the request and the process that started it, so nothing
 * can be left in the context for it. `./TenantWorkflow` puts a
 * {@link WorkflowScope} in every payload and gives it back to the workflow's
 * body with {@link provide}, each time it runs.
 *
 * See {@link fromEvent} for an example.
 *
 * @module
 */

import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Whose behalf a workflow runs on, and why. */
export class WorkflowScope extends Schema.Class<WorkflowScope, { readonly brand: unique symbol }>(
  "@effect-biz/workflow/WorkflowScope",
)({
  /** The tenant it reads and writes. */
  tenantId: Tenancy.TenantId,
  /** The company it acts for, when the event was recorded for one. */
  companyId: Schema.OptionFromNullOr(Tenancy.CompanyId),
  /** Who caused it. No display name: the payload is stored for as long as the workflow is. */
  actor: DomainEvent.ActorRef,
  /** The event that started it. */
  startedBy: DomainEvent.EventId,
  /** The correlation id of that event, which the events the workflow records carry too. */
  correlationId: Schema.NonEmptyString,
}) {}

/** The scope of the workflow that is running; `./Step` reads it. */
export class CurrentScope extends Context.Service<CurrentScope, WorkflowScope>()(
  "@effect-biz/workflow/CurrentScope",
) {}

/** What {@link provide} gives a workflow's body. */
export type Provided = Tenancy.TenantContext | Actor.CurrentActor | CurrentScope;

/**
 * The scope of a workflow that `event` starts.
 *
 * @example
 * ```ts
 * import { DateTime, Option } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as WorkflowScope from "@thomasfosterau/effect-biz-workflow/WorkflowScope";
 *
 * const scope = WorkflowScope.fromEvent(
 *   new DomainEvent.Envelope({
 *     eventId: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *     type: "sales.order.confirmed",
 *     version: 1,
 *     tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *     companyId: Option.none(),
 *     aggregate: new DomainEvent.AggregateRef({ kind: "Order", id: "42", version: 3 }),
 *     occurredAt: DateTime.makeUnsafe("2026-03-01T00:00:00Z"),
 *     actor: new DomainEvent.ActorRef({ kind: "user", id: "sam" }),
 *     correlationId: "request-1",
 *     causationId: Option.none(),
 *     payload: {},
 *   }),
 * );
 * console.log(scope.actor.id, scope.correlationId); // "sam" "request-1"
 * ```
 */
export const fromEvent = (
  event: Pick<
    DomainEvent.Envelope,
    "tenantId" | "companyId" | "actor" | "eventId" | "correlationId"
  >,
): WorkflowScope =>
  new WorkflowScope({
    tenantId: event.tenantId,
    companyId: event.companyId,
    actor: event.actor,
    startedBy: event.eventId,
    correlationId: event.correlationId,
  });

/** The context a workflow's body runs in, but for the company, which is only there when the scope has one. */
const contextOf = (scope: WorkflowScope): Context.Context<Provided> => {
  const base = Context.make(CurrentScope, scope).pipe(
    Context.add(Tenancy.TenantContext, { tenantId: scope.tenantId }),
    Context.add(
      Actor.CurrentActor,
      new Actor.Actor({
        kind: scope.actor.kind,
        id: scope.actor.id,
        displayName: scope.actor.id,
      }),
    ),
    Context.add(DomainEvent.CurrentCorrelation, {
      correlationId: Option.some(scope.correlationId),
      causationId: Option.some<string>(scope.startedBy),
    }),
  );
  return Option.match(scope.companyId, {
    onNone: () => base,
    onSome: (companyId) => Context.add(base, Tenancy.CompanyContext, { companyId }),
  });
};

/**
 * Runs an effect on a scope's behalf: under its tenant, its company when it
 * has one, and its actor (whose display name is the id), with the events it
 * records correlated with the one that started the workflow. A company that is
 * already in the context is taken out when the scope has none.
 */
export const provide: {
  (
    scope: WorkflowScope,
  ): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, Provided>>;
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    scope: WorkflowScope,
  ): Effect.Effect<A, E, Exclude<R, Provided>>;
} = dual(
  2,
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
    scope: WorkflowScope,
  ): Effect.Effect<A, E, Exclude<R, Provided>> =>
    Effect.updateContext(self, (current: Context.Context<Exclude<R, Provided>>) =>
      Context.makeUnsafe<R>(
        Context.merge(Context.omit(Tenancy.CompanyContext)(current), contextOf(scope)).mapUnsafe,
      ),
    ),
);
