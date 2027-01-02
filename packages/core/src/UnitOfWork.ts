/**
 * The unit of work: the transaction boundary of a command, shaped for
 * databases without interactive transactions (Cloudflare D1). It is
 * effect-domain's `Transaction` in its staged-batch mode, with this
 * family's retry policy and `ConcurrencyConflict`.
 *
 * Every command is **load → decide (pure) → commit one batch**. Inside
 * {@link transaction}, a repository's writes are not applied: each is
 * *staged* (with {@link stage}) as a version-guarded write into the
 * transaction's {@link Journal}, and when the command succeeds the unit of
 * work commits every staged write as one atomic batch. A guard that fails at
 * commit (another command committed first) aborts the whole batch with
 * nothing applied, and the command is retried from its load step with
 * bounded exponential backoff, ending in `ConcurrencyConflict` after the
 * last attempt. A command that finds out before its commit that it was
 * overtaken (a repository refuses to replace a version that the command read)
 * is retried in the same way. A command that fails, or is interrupted, before its commit
 * leaves every store untouched: its staged writes are dropped. A store that
 * cannot be reached at commit fails the command with `Unavailable`, which is
 * not retried: whether that batch applied may be unknown. A store that says it
 * rolled the batch back ({@link RolledBack}) leaves no such doubt, so that
 * command is retried, and is `Unavailable` only after the last attempt.
 *
 * - **The service wraps its command**, never the caller; a repository never
 *   opens a transaction itself.
 * - **Nested calls join** the outermost transaction, which alone commits and
 *   retries. A nested call that fails drops only its own staged writes, so
 *   the outer command may recover and commit the rest.
 * - **No read-your-writes.** Reads inside a transaction see committed state,
 *   not the writes staged so far: decide from what you loaded.
 * - **Outside a transaction**, a staged write commits at once as its own
 *   one-write batch.
 * - **Contention is counted**: `effect_biz_unit_of_work_conflicts` counts the
 *   attempts that lost to another command, by `reason`, and
 *   `effect_biz_unit_of_work_exhausted` the commands that ran out of attempts.
 *
 * {@link layerMemory} is the in-memory implementation: its writes are
 * transactional effects over `TxRef`s ({@link MemoryWrite}, staged by
 * `./Memory`), committed together in one `Effect.tx`. A SQL layer builds its
 * own with {@link makeJournal} and {@link make}, over its own write type.
 *
 * See {@link transaction} for an example.
 *
 * @module
 */

import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import { TransientFailure } from "@thomasfosterau/effect-domain/Errors";
import * as Array from "effect/Array";
import type * as Duration from "effect/Duration";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as BizError from "./BizError.js";

/**
 * The unit of work a service wraps each of its commands in: effect-domain's
 * `Transaction` service itself, so a host that runs its own effect-domain
 * aggregates shares one transaction with this family's services.
 */
export const UnitOfWork: typeof Transaction.Transaction = Transaction.Transaction;

/** The unit of work a service wraps each of its commands in. */
export type UnitOfWork = Transaction.Transaction;

/** What a transaction provides to its work: proof that one is open. */
export type InTransaction = Transaction.InTransaction;

/** A failure of the command's own body, kept apart from a failure of its commit. */
class CommandFailed<out E> {
  readonly _tag = "CommandFailed";
  readonly error: E;
  constructor(error: E) {
    this.error = error;
  }
}

const isCommandFailed = <E>(
  failure: CommandFailed<E> | TransientFailure,
): failure is CommandFailed<E> => failure instanceof CommandFailed;

/**
 * What a commit fails with: a guard that did not hold, or a store that cannot
 * be reached.
 */
export type CommitFailure = BizError.ConcurrencyConflict | BizError.Unavailable;

/**
 * A commit that the store gave up and certainly rolled back, as Postgres does
 * with the victim of a deadlock: nothing applied, so {@link make} runs the
 * command again. Only a commit given to `make` fails with it. A caller never
 * sees it: after the last attempt the command fails with `Unavailable`.
 */
export class RolledBack extends Schema.TaggedError<RolledBack, { readonly brand: unique symbol }>()(
  "RolledBack",
  {},
) {
  /** A fixed message. */
  override get message(): string {
    return "The store rolled the commit back";
  }
}

const isRolledBack = Schema.is(RolledBack);

const isConflict = Schema.is(BizError.ConcurrencyConflict);

const isUnavailable = Schema.is(BizError.Unavailable);

/**
 * effect-domain's `TransientFailure` as this family's error: the
 * {@link CommitFailure} it carries as its cause, or, for one another adapter
 * raised, `Unavailable`.
 */
export const failureOf = ({ cause }: TransientFailure): CommitFailure =>
  isConflict(cause) || isUnavailable(cause)
    ? cause
    : new BizError.Unavailable({ service: "Database" });

/** A failure of this family as effect-domain's, carried as its cause: {@link failureOf} reads it back. */
export const toTransient = (failure: CommitFailure | RolledBack): TransientFailure =>
  new TransientFailure({ message: failure.message, cause: failure });

/**
 * Runs a command as one transaction of the unit of work given. A commit that
 * kept conflicting fails with its `ConcurrencyConflict`, and one whose store
 * cannot be reached with `Unavailable`. {@link transaction}
 * does the same with the current unit of work.
 */
export const within = <A, E, R>(
  unitOfWork: UnitOfWork["Service"],
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | CommitFailure, Exclude<R, InTransaction>> =>
  unitOfWork
    .atomically(Effect.mapError(effect, (error) => new CommandFailed(error)))
    .pipe(
      Effect.mapError((failure) => (isCommandFailed(failure) ? failure.error : failureOf(failure))),
    );

/**
 * Runs a command as one transaction of the current {@link UnitOfWork}:
 * load → decide → stage inside `effect`, then one atomic, version-guarded
 * commit, retried from the load step on a conflict.
 *
 * @example
 * ```ts
 * import { Context, Effect, Layer, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Entity from "@thomasfosterau/effect-biz/Entity";
 * import * as Memory from "@thomasfosterau/effect-biz/Memory";
 * import type * as Repository from "@thomasfosterau/effect-biz/Repository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const Ticket = Schema.Struct({
 *   id: Schema.String,
 *   status: Schema.String,
 *   audit: Audit.AuditFields,
 * });
 * type Ticket = typeof Ticket.Type;
 *
 * // Its effect-domain type and aggregate.
 * const TicketEntity = Entity.make("Ticket", Ticket);
 *
 * class Tickets extends Context.Service<Tickets, Repository.Port<Ticket, string>>()(
 *   "example/Tickets",
 * ) {}
 *
 * const ticketsMemory = Layer.effect(
 *   Tickets,
 *   Effect.map(Memory.makeStore<string, Ticket>(), (store) =>
 *     Memory.repository(store, TicketEntity),
 *   ),
 * );
 *
 * // A command: load both tickets, decide, stage two writes; one batch commits them.
 * const merge = (from: string, into: string) =>
 *   UnitOfWork.transaction(
 *     Effect.gen(function* () {
 *       const tickets = yield* Tickets;
 *       const source = yield* tickets.get(from);
 *       const target = yield* tickets.get(into);
 *       yield* tickets.update({ ...source, status: "merged" });
 *       yield* tickets.update({ ...target, status: "open" });
 *     }),
 *   );
 *
 * const program = Effect.gen(function* () {
 *   const tickets = yield* Tickets;
 *   const audit = yield* Audit.created;
 *   yield* tickets.insert({ id: "a", status: "open", audit });
 *   yield* tickets.insert({ id: "b", status: "waiting", audit });
 *   yield* merge("a", "b");
 *   return [(yield* tickets.get("a")).status, (yield* tickets.get("b")).status];
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const statuses = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(Layer.merge(ticketsMemory, UnitOfWork.layerMemory)),
 *     Tenancy.withTenant(tenant),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * );
 * console.log(statuses); // ["merged", "open"]
 * ```
 */
export const transaction = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | CommitFailure, Exclude<R, InTransaction> | UnitOfWork> =>
  UnitOfWork.use((unitOfWork) => within(unitOfWork, effect));

/**
 * Where a transaction collects its staged writes of type `W`: a reference
 * that holds the open transaction's buffer, and is empty outside one. An
 * implementation declares one, once, at module level, with
 * {@link makeJournal}.
 */
export type Journal<W> = Transaction.Journal<W>;

/** A journal of writes `W`, under a key unique to the implementation that declares it. */
export const makeJournal: <W>(key: string) => Journal<W> = Transaction.makeJournal;

/**
 * Stages a write: appends it to the open transaction's buffer, or, outside
 * any transaction, commits it at once as a batch of one with `commit`.
 */
export const stage = <W>(
  journal: Journal<W>,
  write: W,
  commit: (writes: ReadonlyArray<W>) => Effect.Effect<void, CommitFailure>,
): Effect.Effect<void, CommitFailure> =>
  within(once(journal, commit), Transaction.stage(journal, write));

/**
 * A unit of work that commits once, never retrying: joined to the open
 * transaction of `journal` when there is one, else a transaction of its own.
 */
export const once = <W>(
  journal: Journal<W>,
  commit: (writes: ReadonlyArray<W>) => Effect.Effect<void, CommitFailure | RolledBack>,
): UnitOfWork["Service"] =>
  Transaction.staged({
    backend: "effect-biz",
    journal,
    commit: (writes) => Effect.mapError(commit(writes), toTransient),
    attempts: 1,
  });

/** A version of an entity: its name, id and version. */
type Version = readonly [entity: string, id: string, version: number | string];

/** The versions that the running attempt of a command has read; none outside a unit of work. */
const Reads = Context.Reference<Option.Option<Ref.Ref<HashSet.HashSet<Version>>>>(
  "@effect-biz/UnitOfWork/Reads",
  { defaultValue: Option.none },
);

/**
 * Notes that the open transaction, if any, read these rows of an entity. A
 * repository calls it for what its reads return, so that a command which
 * another one overtakes before its write is retried: a `ConcurrencyConflict`
 * that expected a version noted here comes of what the command read, while
 * any other names a version that the command was given, which no retry helps.
 */
export const noteReads = (
  entity: string,
  rows: ReadonlyArray<{ readonly id: string; readonly version: number | string }>,
): Effect.Effect<void> =>
  Effect.flatMap(
    Effect.service(Reads),
    Option.match({
      onNone: () => Effect.void,
      onSome: (reads) =>
        Ref.update(
          reads,
          HashSet.union(
            HashSet.fromIterable(
              Array.map(rows, ({ id, version }) => [entity, id, version] as const),
            ),
          ),
        ),
    }),
  );

/** How a unit of work retries a command whose commit conflicted or was rolled back. */
export interface Options {
  /** How many times the command runs at most, the first included. Default 5. */
  readonly attempts?: number;
  /** The delay before the first retry, doubled (with jitter) before each next one. Default 10 ms. */
  readonly backoff?: Duration.Input;
}

/** Whether a command failed because another one replaced a version that it read. */
const isOvertaken = <E>(
  reads: Ref.Ref<HashSet.HashSet<Version>>,
  { error }: CommandFailed<E>,
): Effect.Effect<boolean> => {
  // `within` wraps the command's failure before the unit of work does.
  if (error instanceof CommandFailed) return isOvertaken(reads, error);
  return isConflict(error)
    ? Effect.map(Ref.get(reads), HashSet.has<Version>([error.entity, error.id, error.expected]))
    : Effect.succeed(false);
};

/** Why an attempt may run again. */
type Contention = "conflict" | "rolled_back" | "overtaken";

/** Why the attempt that failed may run again, or `None` when running it again would not help. */
const contentionOf = <E>(
  reads: Ref.Ref<HashSet.HashSet<Version>>,
  failure: CommandFailed<E> | TransientFailure,
): Effect.Effect<Option.Option<Contention>> => {
  if (isCommandFailed(failure)) {
    return Effect.map(isOvertaken(reads, failure), (overtaken) =>
      overtaken ? Option.some("overtaken") : Option.none(),
    );
  }
  if (isConflict(failure.cause)) return Effect.succeedSome("conflict");
  return isRolledBack(failure.cause) ? Effect.succeedSome("rolled_back") : Effect.succeedNone;
};

const conflicts = /* @__PURE__ */ Metric.counter("effect_biz_unit_of_work_conflicts", {
  description: "Attempts of a command that lost to another command, by reason",
  incremental: true,
});

const exhausted = /* @__PURE__ */ Metric.counter("effect_biz_unit_of_work_exhausted", {
  description: "Commands that still conflicted on their last attempt",
  incremental: true,
});

/**
 * A unit of work over `journal`: its `atomically` opens a fresh
 * buffer, runs the command with it, and hands the staged writes to `commit`,
 * which must apply all of them or none and fail with `ConcurrencyConflict`
 * when a guard does not hold, {@link RolledBack} when the store gave the batch
 * up and certainly applied none of it, or `Unavailable` when the store cannot be
 * reached. The commit is uninterruptible. A commit that conflicts or is rolled
 * back is retried, and so is a command that fails with the conflict of a version it read itself
 * ({@link noteReads}), as another command overtook it. No other failure of the
 * command is: the conflict of a stale version it was given is returned as it
 * is. After the last attempt it fails with
 * effect-domain's `TransientFailure`, its cause the conflict or the rollback,
 * which {@link transaction} and {@link within} return as the conflict itself
 * or as `Unavailable`.
 */
export const make = <W>(
  journal: Journal<W>,
  commit: (writes: ReadonlyArray<W>) => Effect.Effect<void, CommitFailure | RolledBack>,
  options: Options = {},
): UnitOfWork["Service"] => {
  const schedule = Schedule.exponential(options.backoff ?? "10 millis").pipe(
    Schedule.jittered,
    Schedule.upTo({ times: Math.max(0, (options.attempts ?? 5) - 1) }),
  );
  const single = once(journal, commit);
  const retried = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Ref.make(HashSet.empty<Version>()), (reads) =>
      Ref.set(reads, HashSet.empty()).pipe(
        Effect.andThen(
          single.atomically(Effect.mapError(effect, (error) => new CommandFailed(error))),
        ),
        Effect.provideService(Reads, Option.some(reads)),
        // Counted here, since the last attempt's failure is not put to `while`.
        Effect.tapError((failure) =>
          Effect.flatMap(
            contentionOf(reads, failure),
            Option.match({
              onNone: () => Effect.void,
              onSome: (reason) => Metric.update(Metric.withAttributes(conflicts, { reason }), 1),
            }),
          ),
        ),
        Effect.retry({
          schedule,
          while: (failure) => Effect.map(contentionOf(reads, failure), Option.isSome),
        }),
        Effect.tapError((failure) =>
          Effect.flatMap(contentionOf(reads, failure), (reason) =>
            Option.isSome(reason) ? Metric.update(exhausted, 1) : Effect.void,
          ),
        ),
        Effect.mapError((failure) => (isCommandFailed(failure) ? failure.error : failure)),
      ),
    );
  return UnitOfWork.of({
    atomically: (effect) =>
      Effect.flatMap(Effect.service(journal.current), (open) =>
        Option.isSome(open) ? single.atomically(effect) : retried(effect),
      ),
  });
};

/**
 * A staged in-memory write: a transactional effect over `TxRef`s that
 * checks its own guard and applies its change, failing with
 * `ConcurrencyConflict` (and so aborting the batch) when the guard does not
 * hold. `./Memory` builds them.
 */
export type MemoryWrite = Effect.Effect<void, BizError.ConcurrencyConflict>;

/** The in-memory journal `./Memory` stages its writes into. */
export const memoryJournal: Journal<MemoryWrite> = makeJournal<MemoryWrite>(
  "@effect-biz/UnitOfWork/memoryJournal",
);

/**
 * Commits in-memory writes as one batch: all of them in one `Effect.tx`,
 * so a failing guard rolls back every write before it, in every store.
 */
export const commitMemory = (
  writes: ReadonlyArray<MemoryWrite>,
): Effect.Effect<void, BizError.ConcurrencyConflict> =>
  Effect.tx(Effect.forEach(writes, (write) => write, { concurrency: 1, discard: true }));

/** An in-memory unit of work, with its retry tuned by `options`. */
export const makeMemory = (options?: Options): UnitOfWork["Service"] =>
  make(memoryJournal, commitMemory, options);

/**
 * The in-memory {@link UnitOfWork}, for tests and embedded hosts: it commits
 * the writes `./Memory` stages, across every store, in one `Effect.tx`, and
 * retries a conflicting command up to 5 times from 10 ms of backoff.
 */
export const layerMemory: Layer.Layer<UnitOfWork> = Layer.succeed(UnitOfWork, makeMemory());
