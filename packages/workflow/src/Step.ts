/**
 * A step of a workflow that writes, and whose writes happen once.
 *
 * An engine runs an activity again when the process stops after the activity's
 * writes committed and before its result was stored. {@link once} commits a
 * mark with the writes, in core's `Subscriber.Inbox`, so the second run finds
 * the mark and writes nothing. Something outside the database (an email, a
 * payment) can't share that commit: use an `Activity`, and give the other side
 * `Activity.idempotencyKey`.
 *
 * See {@link once} for an example.
 *
 * @module
 */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import * as WorkflowScope from "./WorkflowScope.js";

const isUnavailable = Schema.is(BizError.Unavailable);

const isConflict = Schema.is(BizError.ConcurrencyConflict);

/** From 200 ms, to once a minute. */
const backoff = Schedule.min([
  Schedule.exponential("200 millis", 1.5),
  Schedule.spaced("1 minute"),
]);

/** What a step needs beside its own services: the unit of work, the inbox and the workflow's scope. */
export type Requirements =
  | UnitOfWork.UnitOfWork
  | Subscriber.Inbox
  | WorkflowScope.CurrentScope
  | Tenancy.TenantContext;

/**
 * An activity whose `execute` runs in one unit of work, and whose writes and
 * events are committed once for each execution of the workflow. `name` is
 * unique in the workflow, and stored.
 *
 * A failure in `error` is the step's result, and commits nothing. While the
 * database can't be reached the step tries again, up to once a minute, until
 * it can. A write that still conflicts after ten more tries is a defect, which
 * ends the workflow.
 *
 * A step returns nothing, as its second run can't know what the first one
 * returned: read what it wrote in an `Activity` after it.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Ref, Schema } from "effect";
 * import { WorkflowEngine } from "effect/workflow";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as Step from "@thomasfosterau/effect-biz-workflow/Step";
 * import * as TenantWorkflow from "@thomasfosterau/effect-biz-workflow/TenantWorkflow";
 * import * as WorkflowScope from "@thomasfosterau/effect-biz-workflow/WorkflowScope";
 *
 * const Release = TenantWorkflow.make("example.release", {
 *   payload: { orderId: Schema.String },
 *   idempotencyKey: ({ orderId }) => orderId,
 * });
 *
 * const scope = new WorkflowScope.WorkflowScope({
 *   tenantId: Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab"),
 *   companyId: Option.none(),
 *   actor: new DomainEvent.ActorRef({ kind: "user", id: "sam" }),
 *   startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *   correlationId: "request-1",
 * });
 *
 * const program = Effect.gen(function* () {
 *   const released = yield* Ref.make<ReadonlyArray<string>>([]);
 *   const workflows = TenantWorkflow.toLayer(Release, ({ orderId }) =>
 *     // In place of a repository's `execute`.
 *     Step.once({ name: "release", execute: Ref.update(released, (ids) => [...ids, orderId]) }),
 *   );
 *   yield* Release.execute({ scope, orderId: "SO-1" }).pipe(Effect.provide(workflows));
 *   return yield* Ref.get(released);
 * });
 *
 * const layer = Layer.mergeAll(
 *   WorkflowEngine.layerMemory,
 *   Subscriber.layerInboxMemory,
 *   UnitOfWork.layerMemory,
 * );
 * Effect.runPromise(program.pipe(Effect.provide(layer))).then(console.log); // [ "SO-1" ]
 * ```
 */
export const once = <R, Error extends Schema.Constraint = typeof Schema.Never>(options: {
  readonly name: string;
  readonly error?: Error;
  readonly execute: Effect.Effect<void, Error["Type"] | UnitOfWork.CommitFailure, R>;
}): Activity.Activity<
  typeof Schema.Void,
  Error,
  | Requirements
  | Exclude<
      Exclude<R, UnitOfWork.InTransaction>,
      WorkflowEngine.WorkflowInstance | WorkflowEngine.WorkflowEngine
    >
> => {
  const attempt = Effect.fnUntraced(function* () {
    const inbox = yield* Subscriber.Inbox;
    const { startedBy } = yield* WorkflowScope.CurrentScope;
    const { executionId } = yield* WorkflowEngine.WorkflowInstance;
    const mark = `workflow/${executionId}/${options.name}`;
    if (yield* inbox.has(mark, startedBy)) {
      return;
    }
    yield* options.execute;
    yield* inbox.mark(mark, startedBy);
  });
  return Activity.make({
    name: options.name,
    error: options.error,
    execute: UnitOfWork.transaction(attempt()).pipe(
      Effect.retry({ schedule: backoff, while: isUnavailable }),
      Effect.retry({ schedule: backoff, while: isConflict, times: 10 }),
      Effect.catchIf(isConflict, Effect.die),
      Effect.catchIf(isUnavailable, Effect.die),
    ),
  });
};
