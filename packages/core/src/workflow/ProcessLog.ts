/**
 * Where `./ProcessManager` writes what its processes do, for `./Processes` to
 * read. A provider keeps it, and {@link layerMemory} does for tests.
 *
 * Each write is staged into the open unit of work, so that what a process says
 * it did commits with what it did.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import type * as Actor from "../Actor.js";
import type * as DomainEvent from "../DomainEvent.js";
import * as Memory from "../Memory.js";
import type * as Tenancy from "../Tenancy.js";
import type * as UnitOfWork from "../UnitOfWork.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import { entity, recording } from "./internal/processes.js";
import type * as Process from "./Process.js";
import * as Processes from "./Processes.js";

/** A process that starts. */
export interface Begun {
  /** Its id. */
  readonly id: Process.ProcessId;
  /** Its manager's name. */
  readonly name: string;
  /** The document it is about. */
  readonly documentId: string;
  /** The company it acts for. */
  readonly companyId: Option.Option<Tenancy.CompanyId>;
  /** The event that started it. */
  readonly startedBy: DomainEvent.EventId;
}

/** Something that happened to a process that has started. */
export interface Happening {
  /** What happened. */
  readonly action: Process.Action;
  /** The step, or what it waits for. */
  readonly name?: string;
  /** How long it waits. */
  readonly within?: Duration.Duration;
  /** The event that it waited for. */
  readonly eventId?: DomainEvent.EventId;
  /** What failed: an error's tag. */
  readonly failure?: string;
}

/** The port that a process manager writes to. */
export class ProcessLog extends Context.Service<
  ProcessLog,
  {
    /** Stages a new process, which is running. */
    readonly begin: (
      begun: Begun,
    ) => Effect.Effect<void, UnitOfWork.CommitFailure, Tenancy.TenantContext | Actor.CurrentActor>;
    /** Stages what happened to a process. */
    readonly add: (
      id: Process.ProcessId,
      happening: Happening,
    ) => Effect.Effect<void, UnitOfWork.CommitFailure, Tenancy.TenantContext | Actor.CurrentActor>;
  }
>()("@effect-biz/workflow/ProcessLog") {}

/**
 * The log and the service that reads it, in memory, for tests. It needs
 * `UnitOfWork.layerMemory`.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option } from "effect";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Process from "@thomasfosterau/effect-biz/workflow/Process";
 * import * as Processes from "@thomasfosterau/effect-biz/workflow/Processes";
 * import * as ProcessLog from "@thomasfosterau/effect-biz/workflow/ProcessLog";
 * import * as Auth from "@thomasfosterau/effect-auth";
 *
 * const id = Process.ProcessId.make("run-1");
 *
 * const program = Effect.gen(function* () {
 *   const log = yield* ProcessLog.ProcessLog;
 *   yield* log.begin({
 *     id,
 *     name: "sales.order-to-cash",
 *     documentId: "SO-1",
 *     companyId: Option.none(),
 *     startedBy: DomainEvent.EventId.make("0190a6e4-1c2d-7abc-8def-0123456789ac"),
 *   });
 *   yield* log.add(id, { action: "step-done", name: "reserve" });
 *   const { status, history } = yield* Processes.Processes.use((processes) => processes.get(id));
 *   return [status, ...history.map(({ action }) => action)];
 * });
 *
 * const layer = ProcessLog.layerMemory.pipe(Layer.provide(Authorization.layerPermissive));
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Authorization.withActor(),
 *     Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "sam")),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * ).then(console.log); // [ "running", "started", "step-done" ]
 * ```
 */
export const layerMemory: Layer.Layer<
  ProcessLog | Processes.Processes,
  never,
  Auth.Authorizer.Authorizer
> = Layer.effectContext(
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Process.ProcessId, Process.Process>();
    const repository = Memory.repository(store, entity);
    const processes = yield* Processes.make(repository);

    return Context.make(ProcessLog, recording(repository)).pipe(
      Context.add(Processes.Processes, processes),
    );
  }),
);
