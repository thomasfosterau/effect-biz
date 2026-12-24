/** What every service of this package is built with. */
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import type * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A repository of an entity's rows. */
export type PortOf<E> =
  E extends Entity.Entity<infer A, infer K, infer _T, infer _Event> ? Repository.Port<A, K> : never;

/** The verbs of every service here. */
export const verbs = ["create", "read", "list", "update", "archive", "restore"] as const;

/** One of {@link verbs}. */
export type Verb = (typeof verbs)[number];

/** What a service's commands need besides the repositories. */
export const toolkit = Effect.all(
  {
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

type Toolkit = Effect.Success<typeof toolkit>;

/** Checks a command's input against its schema, for a caller the types did not hold. */
export const validated = <A>(schema: Schema.Codec<A, unknown>, input: A) =>
  BizError.decodeUnknown(Schema.toType(schema))(input);

/** Every item of a paged read, however many pages it takes. */
export const everyPage = <A, E, R>(
  read: (request: Page.Request) => Effect.Effect<Page.Page<A>, E, R>,
  request: Page.Request = { limit: Page.maxLimit },
): Effect.Effect<ReadonlyArray<A>, E, R> =>
  Effect.flatMap(read(request), ({ items, nextCursor }) =>
    Option.match(nextCursor, {
      onNone: () => Effect.succeed(items),
      onSome: (cursor) =>
        Effect.map(everyPage(read, { ...request, cursor }), Arr.prependAll(items)),
    }),
  );

/** The events every entity here records of its life. */
export interface Lifecycle<P> {
  readonly Created: DomainEvent.DomainEvent<string, P, unknown>;
  readonly Updated: DomainEvent.DomainEvent<string, P, unknown>;
  readonly Archived: DomainEvent.DomainEvent<string, P, unknown>;
  readonly Restored: DomainEvent.DomainEvent<string, P, unknown>;
}

/** What {@link crud} makes a service's common methods from. */
export interface Options<A extends Audit.Audited, K extends string, P, Q> {
  readonly entity: string;
  readonly actions: Authorization.Catalogue<string, Verb>;
  readonly repository: Omit<Repository.Port<A, K>, "find"> & {
    readonly find: (query: Q, request?: Page.Request) => ReturnType<Repository.Port<A, K>["find"]>;
  };
  readonly events: Lifecycle<P>;
  readonly payload: (entity: A) => P;
}

/**
 * The methods every service here has, and what its own commands are written
 * with: authorise, then load, decide, and commit the change with its event.
 */
export const crud = <A extends Audit.Audited, K extends A["id"] & string, P, Q = Query.Query<A>>(
  { unitOfWork, recorder, ids, authorizer }: Toolkit,
  { entity, actions, repository, events, payload }: Options<A, K, P, Q>,
) => {
  const authorize = (verb: Verb, id: string) =>
    Effect.provideService(
      Authorization.authorize(actions.action(verb), Auth.Entity.ref(actions.entityType, id)),
      Auth.Authorizer.Authorizer,
      authorizer,
    );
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
        if (Eq.equals(next, current)) return current;
        const updated = yield* repository.update(next);
        yield* record(event, updated);
        return updated;
      }),
    );
  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: K, version?: number) {
      yield* authorize(verb, id);
      return yield* transact(
        Effect.gen(function* () {
          const current = version ?? (yield* repository.get(id)).audit.version;
          const stored = yield* repository[verb](id, current);
          yield* record(verb === "archive" ? events.Archived : events.Restored, stored);
          return stored;
        }),
      );
    });
  return {
    authorize,
    transact,
    insert,
    change,
    /** A new id of a kind. */
    generate: <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
      Effect.provideService(Id.generate(schema), Id.IdGenerator, ids),
    get: Effect.fnUntraced(function* (id: K) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query: Q, request?: Page.Request) {
      yield* authorize("list", "*");
      return yield* repository.find(query, request);
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** The methods {@link crud} gives a service. */
export interface Crud<A extends Audit.Audited, K extends string, Q = Query.Query<A>> {
  /** The one with this id, archived or not. */
  readonly get: (
    id: K,
  ) => Effect.Effect<
    A,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Q,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<A>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Archives it: nothing new uses it, and it changes no more until it is restored. */
  readonly archive: (
    id: K,
    version?: number,
  ) => Effect.Effect<A, Parties.CommandError, Parties.CallContext>;
  /** Restores an archived one. */
  readonly restore: (
    id: K,
    version?: number,
  ) => Effect.Effect<A, Parties.CommandError, Parties.CallContext>;
}

/** An entity's fields, with those a command gave in place of its own. */
export const patched = <A extends object>(
  current: A,
  input: { readonly [K in keyof A]?: A[K] },
): { readonly [K in keyof A]: A[K] } => Object.assign({}, current, input);
