/** What the services of a module's plain entities are built with. */
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Actor from "../Actor.js";
import type * as Audit from "../Audit.js";
import * as BizError from "../BizError.js";
import type * as DomainEvent from "../DomainEvent.js";
import * as EventRecorder from "../EventRecorder.js";
import * as Id from "../Id.js";
import type * as Page from "../Page.js";
import type * as Query from "../Query.js";
import type * as Repository from "../Repository.js";
import type * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";

/** What every call runs under: the tenant, the actor its audit fields name, and the principal it is authorised as. */
export type CallContext =
  | Tenancy.TenantContext
  | Actor.CurrentActor
  | Auth.Authorizer.CurrentPrincipal;

/** What any command on a stored entity fails with. */
export type CommandError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.ConcurrencyConflict
  | BizError.InvalidTransition;

/** The verbs of every service here. */
export const verbs = ["create", "read", "list", "update", "archive", "restore"] as const;

/** One of {@link verbs}. */
export type Verb = (typeof verbs)[number];

/** What commands need besides the repositories. */
export const lifecycleTools = Effect.all(
  {
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

type LifecycleTools = Effect.Success<typeof lifecycleTools>;

/** The events every entity here records of its life. */
export interface Lifecycle<P> {
  readonly Created: DomainEvent.DomainEvent<string, P, unknown>;
  readonly Updated: DomainEvent.DomainEvent<string, P, unknown>;
  readonly Archived: DomainEvent.DomainEvent<string, P, unknown>;
  readonly Restored: DomainEvent.DomainEvent<string, P, unknown>;
}

/** What {@link lifecycle} makes the common methods from. */
export interface LifecycleOptions<A extends Audit.Audited, K extends string, P, Q> {
  readonly entity: string;
  readonly repository: Omit<Repository.Port<A, K>, "find"> & {
    readonly find: (query: Q, request?: Page.Request) => ReturnType<Repository.Port<A, K>["find"]>;
  };
  readonly events: Lifecycle<P>;
  readonly payload: (entity: A) => P;
}

/**
 * The methods that every plain entity has, over its repository, and what its
 * own commands are written with: load, decide, and commit the change with
 * its event. They ask for no permission.
 */
export const lifecycle = <
  A extends Audit.Audited,
  K extends A["id"] & string,
  P,
  Q = Query.Query<A>,
>(
  { unitOfWork, recorder, ids }: LifecycleTools,
  { entity, repository, events, payload }: LifecycleOptions<A, K, P, Q>,
) => {
  const transact = <B, E, R>(effect: Effect.Effect<B, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);
  const record = (event: DomainEvent.DomainEvent<string, P, unknown>, stored: A) =>
    recorder.record(
      event.of({
        aggregate: { kind: entity, id: stored.id, version: stored.audit.version },
        payload: payload(stored),
      }),
    );
  /** Stores a new entity with its event; the caller opens the transaction. */
  const insert = (row: A) =>
    Effect.andThen(repository.insert(row), record(events.Created, row)).pipe(
      Effect.catchTag("AlreadyExists", Effect.die),
      Effect.as(row),
    );
  /**
   * Loads an entity, stores what `decide` makes of it and records an event,
   * all in one transaction; a decision that changes nothing does neither.
   */
  const change = <E, R>(
    id: K,
    version: Option.Option<number>,
    decide: (current: A) => Effect.Effect<A, E, R>,
    event: DomainEvent.DomainEvent<string, P, unknown> = events.Updated,
  ) =>
    transact(
      Effect.gen(function* () {
        const stored = yield* repository.get(id);
        const current = yield* Option.match(version, {
          onNone: () => Effect.succeed(stored),
          onSome: (expected) =>
            expected === stored.audit.version
              ? Effect.succeed(stored)
              : Effect.fail(
                  new BizError.ConcurrencyConflict({
                    entity,
                    id,
                    expected,
                    actual: stored.audit.version,
                  }),
                ),
        });
        const next = yield* decide(current);
        if (Equal.equals(next, current)) return current;
        const updated = yield* repository.update(next);
        yield* record(event, updated);

        return updated;
      }),
    );
  const setArchived = (verb: "archive" | "restore") => (id: K, version?: number) =>
    transact(
      Effect.gen(function* () {
        const current = version ?? (yield* repository.get(id)).audit.version;
        const stored = yield* repository[verb](id, current);
        yield* record(verb === "archive" ? events.Archived : events.Restored, stored);

        return stored;
      }),
    );
  return {
    transact,
    record,
    insert,
    change,
    /** A new id of a kind. */
    generate: <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
      Effect.provideService(Id.generate(schema), Id.IdGenerator, ids),
    get: (id: K) => repository.get(id),
    find: (query: Q, request?: Page.Request) => repository.find(query, request),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** The common methods of a provider's implementation. */
interface Unguarded<A extends Audit.Audited, K extends string, Q, E> {
  readonly get: (
    id: K,
  ) => Effect.Effect<A, Exclude<ReadError, BizError.ValidationError>, UnguardedContext>;
  readonly find: (
    query: Q,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<A>, Exclude<ReadError, BizError.NotFound>, UnguardedContext>;
  readonly archive: (
    id: K,
    version?: number,
  ) => Effect.Effect<A, ChangeError | E, UnguardedContext>;
  readonly restore: (id: K, version?: number) => Effect.Effect<A, ChangeError, UnguardedContext>;
}

type UnguardedContext = Exclude<CallContext, Auth.Authorizer.CurrentPrincipal>;

type ReadError = BizError.Unavailable | BizError.NotFound | BizError.ValidationError;

type ChangeError = Exclude<CommandError, BizError.Forbidden>;

/**
 * The common methods of `service`, over a provider's own: each asks for
 * permission first. `E` is what else archiving is refused with.
 */
export const guarded = <A extends Audit.Audited, K extends string, Q, E = never>(
  service: string,
  authorize: (
    verb: Verb,
    id: string,
  ) => Effect.Effect<unknown, BizError.Forbidden | BizError.Unavailable, CallContext>,
  provider: Unguarded<A, K, Q, E>,
): Omit<Crud<A, K, Q>, "archive"> & {
  readonly archive: (id: K, version?: number) => Effect.Effect<A, CommandError | E, CallContext>;
} => ({
  get: Effect.fn(`${service}.get`)(function* (id) {
    yield* authorize("read", id);
    return yield* provider.get(id);
  }),
  find: Effect.fn(`${service}.find`)(function* (query, request) {
    yield* authorize("list", "*");
    return yield* provider.find(query, request);
  }),
  archive: Effect.fn(`${service}.archive`)(function* (id, version) {
    yield* authorize("archive", id);
    return yield* provider.archive(id, version);
  }),
  restore: Effect.fn(`${service}.restore`)(function* (id, version) {
    yield* authorize("restore", id);
    return yield* provider.restore(id, version);
  }),
});

/** The methods that every plain entity's service has. */
export interface Crud<A extends Audit.Audited, K extends string, Q = Query.Query<A>> {
  /** The one with this id, archived or not. */
  readonly get: (
    id: K,
  ) => Effect.Effect<A, BizError.Forbidden | BizError.Unavailable | BizError.NotFound, CallContext>;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Q,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<A>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /** Archives it: nothing new uses it, and it changes no more until it is restored. */
  readonly archive: (id: K, version?: number) => Effect.Effect<A, CommandError, CallContext>;
  /** Restores an archived one. */
  readonly restore: (id: K, version?: number) => Effect.Effect<A, CommandError, CallContext>;
}

/** An entity's fields, with those a command gave in place of its own. */
export const patched = <A extends object>(
  current: A,
  input: { readonly [K in keyof A]?: A[K] },
): { readonly [K in keyof A]: A[K] } => Object.assign({}, current, input);
