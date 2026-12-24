/**
 * Durable workflows that run for a tenant: Effect's `Workflow`, with a
 * {@link WorkflowScope.WorkflowScope} in every payload and the tenant in every
 * execution's id.
 *
 * {@link make} declares one, {@link toLayer} gives it a body, and
 * `./WorkflowSubscriber` starts it when an event happens. The body runs again
 * from the top whenever the workflow resumes, and skips what is already done:
 * put every effect in an `Activity`, or in `./Step` when it writes.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import type * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Workflow from "effect/workflow/Workflow";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as WorkflowScope from "./WorkflowScope.js";

/** The fields every payload has. */
export type ScopeFields = {
  /** Whose behalf the workflow runs on. */
  readonly scope: typeof WorkflowScope.WorkflowScope;
};

/** A payload schema that has a scope. */
export interface ScopedPayload extends Schema.Top {
  /** Its fields, the scope among them. */
  readonly fields: Schema.Struct.Fields & ScopeFields;
  /** What it decodes to. */
  readonly Type: { readonly scope: WorkflowScope.WorkflowScope };
}

/** The payload schema of a workflow declared with `Fields`. */
export type PayloadOf<Fields extends Schema.Struct.Fields> = Schema.Struct<Fields & ScopeFields>;

/** Reads the scope of a payload, whose generic type TypeScript can't look into. */
const scoped = Schema.decodeUnknownSync(
  Schema.toType(Schema.Struct({ scope: WorkflowScope.WorkflowScope })),
);

/** What {@link make} takes. */
export interface Options<
  Fields extends Schema.Struct.Fields,
  Success extends Schema.Top,
  Error extends Schema.Top,
> {
  /** The payload's own fields; `scope` is added to them. Ids rather than records, which would be stale. */
  readonly payload: Fields & { readonly scope?: never };
  /**
   * What makes an execution the same as another, within a tenant: starting it
   * twice with the same key runs it once. Usually the id of what it is about.
   */
  readonly idempotencyKey: (payload: PayloadOf<Fields>["Type"]) => string;
  /** What it ends with; nothing by default. */
  readonly success?: Success;
  /** What it can fail with; nothing by default. */
  readonly error?: Error;
  /** Effect's annotations, such as `Workflow.SuspendOnFailure`. */
  readonly annotations?: Context.Context<never>;
}

/**
 * Declares a workflow. Its `tag` and the shape of its payload are stored:
 * keep both while an execution is unfinished.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Schema } from "effect";
 * import { Activity, DurableClock, WorkflowEngine } from "effect/workflow";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as TenantWorkflow from "@thomasfosterau/effect-biz/workflow/TenantWorkflow";
 * import * as WorkflowScope from "@thomasfosterau/effect-biz/workflow/WorkflowScope";
 *
 * const Greeting = TenantWorkflow.make("example.greeting", {
 *   payload: { name: Schema.String },
 *   idempotencyKey: ({ name }) => name,
 *   success: Schema.String,
 * });
 *
 * const layer = TenantWorkflow.toLayer(Greeting, ({ name }) =>
 *   Effect.gen(function* () {
 *     yield* DurableClock.sleep({ name: "pause", duration: "10 millis" });
 *     return yield* Activity.make({
 *       name: "greet",
 *       success: Schema.String,
 *       execute: Effect.map(Tenancy.currentTenant, (tenant) => `${name} of ${tenant.slice(0, 4)}`),
 *     });
 *   }),
 * ).pipe(Layer.provideMerge(WorkflowEngine.layerMemory));
 *
 * const scope = new WorkflowScope.WorkflowScope({
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   companyId: Option.none(),
 *   actor: new DomainEvent.ActorRef({ kind: "user", id: "sam" }),
 *   startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *   correlationId: "request-1",
 * });
 *
 * const program = Greeting.execute({ scope, name: "Sam" });
 * Effect.runPromise(program.pipe(Effect.provide(layer))).then(console.log); // "Sam of 0190"
 * ```
 */
export const make = <
  const Tag extends string,
  const Fields extends Schema.Struct.Fields,
  Success extends Schema.Top = typeof Schema.Void,
  Error extends Schema.Top = typeof Schema.Never,
>(
  tag: Tag,
  options: Options<Fields, Success, Error>,
): Workflow.Workflow<Tag, PayloadOf<Fields>, Success, Error> => {
  const payload: PayloadOf<Fields> = Schema.Struct({
    ...options.payload,
    scope: WorkflowScope.WorkflowScope,
  });
  return Workflow.make(tag, {
    ...options,
    payload,
    idempotencyKey: (value) => `${scoped(value).scope.tenantId}/${options.idempotencyKey(value)}`,
  });
};

/**
 * The layer that runs a workflow on the current engine. `execute` runs under
 * the payload's scope: its tenant, company and actor (`WorkflowScope.provide`),
 * and so does every activity in it.
 */
export const toLayer = <
  Tag extends string,
  Payload extends ScopedPayload,
  Success extends Schema.Top,
  Error extends Schema.Top,
  R,
>(
  workflow: Workflow.Workflow<Tag, Payload, Success, Error>,
  execute: (
    payload: Payload["Type"],
    executionId: string,
  ) => Effect.Effect<Success["Type"], Error["Type"], R>,
): Layer.Layer<
  never,
  never,
  | WorkflowEngine.WorkflowEngine
  | Exclude<
      Exclude<R, WorkflowScope.Provided>,
      | WorkflowEngine.WorkflowEngine
      | WorkflowEngine.WorkflowInstance
      | Workflow.Execution<Tag>
      | Scope.Scope
    >
  | Workflow.RequirementsHandler<Workflow.Workflow<Tag, Payload, Success, Error>>
> =>
  workflow.toLayer((payload, executionId) =>
    WorkflowScope.provide(execute(payload, executionId), payload.scope),
  );
