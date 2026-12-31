/**
 * Entities as effect-domain types and aggregates.
 *
 * {@link make} turns an entity's schema into an {@link Entity}: an
 * effect-domain type of its fields with the kernel's tenancy, audit and
 * archive stamps, and the aggregate over it, which decides {@link Create},
 * {@link Update} and effect-domain's `Archive` and `Restore`. The entity
 * class stays what callers read and write; its nested `audit` holds the
 * stamps and the version.
 *
 * A store fills {@link Storage}, and {@link repository} is the whole
 * `Repository.Port` over it, each write one command of the aggregate.
 * `./Memory` and the SQL module are both built this way. A domain module
 * adds its own commands to `entity.aggregate` with `handles`, and runs them
 * with the repository's {@link Repository.execute}, which records the events
 * a decision carries through `./EventRecorder`.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Archive from "@thomasfosterau/effect-domain/Archive";
import * as DomainAudit from "@thomasfosterau/effect-domain/Audit";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Errors from "@thomasfosterau/effect-domain/Errors";
import * as History from "@thomasfosterau/effect-domain/History";
import * as Ontology from "@thomasfosterau/effect-domain/Ontology";
import * as DomainOutbox from "@thomasfosterau/effect-domain/Outbox";
import type * as DomainRepository from "@thomasfosterau/effect-domain/Repository";
import * as DomainTenancy from "@thomasfosterau/effect-domain/Tenancy";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Struct from "effect/Struct";
import * as Actor from "./Actor.js";
import * as Audit from "./Audit.js";
import * as BizError from "./BizError.js";
import type * as DomainEvent from "./DomainEvent.js";
import * as EventRecorder from "./EventRecorder.js";
import type * as Port from "./Repository.js";
import * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** Creates the entity it carries. A stored entity with its key is `AlreadyExists`. */
export interface Create<A> {
  readonly _tag: "Create";
  /** The entity to store, at version 1. */
  readonly entity: A;
}

/** Replaces an active entity's fields with those of the entity it carries (its id never changes). */
export interface Update<A> {
  readonly _tag: "Update";
  /** The entity with its new field values. */
  readonly entity: A;
}

/** The commands every entity's aggregate decides. */
export type Command<A> = Create<A> | Update<A> | Archive.Archive | Archive.Restore;

/** An entity's field values, by name; its schema gives each its type. */
type Values = Schema.Struct.Type<Schema.Struct.Fields>;

/** The stamps effect-domain fills at commit: the tenant, who and when, and the archive state. */
type StampFields = typeof DomainTenancy.fields & typeof DomainAudit.fields & typeof Archive.fields;

/** The fields of an entity's schema: an id, its audit fields, and the entity's own. */
export interface Fields extends Schema.Struct.Fields {
  readonly id: Schema.Codec<string, string>;
  readonly audit: typeof Audit.AuditFields;
}

/** The effect-domain type of an entity with the fields `F`: its own, and the kernel's stamps. */
export type TypeOf<Name extends string, F extends Fields> = Type.Type<
  Name,
  { readonly [K in Exclude<keyof F, "audit" | number | symbol>]: F[K] } & StampFields
>;

/** An entity schema: a `Schema.Class` or `Schema.Struct` with an `id` and an `audit` field. */
export type EntitySchema<A extends Audit.Audited, F extends Fields> = Schema.Codec<A, unknown> & {
  readonly fields: F;
  readonly make: (input: never) => A;
};

/**
 * An entity `A` as an effect-domain type `T` and the aggregate over it,
 * keyed by `K`, whose decisions may carry events `Event`.
 */
export interface Entity<
  in out A extends Audit.Audited,
  in out K extends string,
  in out T extends Type.Any,
  in out Event extends Aggregate.Tagged,
> {
  /** The entity kind, which its errors name: `"Company"`. */
  readonly name: T["name"];
  /** The entity's schema, as given. */
  readonly schema: Schema.Codec<A, unknown>;
  /** The codec of the key it is stored under. */
  readonly key: Schema.Codec<K, string>;
  /** The key an entity is stored under: its id unless {@link make} was told otherwise. */
  readonly keyOf: (entity: A) => K;
  /** The effect-domain type. */
  readonly type: T;
  /** The effect-domain aggregate; a domain module adds its commands with `handles`. */
  readonly aggregate: Aggregate.Rooted<T, T, K, Event, Command<A>, BizError.InvalidTransition>;
  /** The entity with these field values (its `id` and `audit` included); throws on one its schema refuses. */
  readonly make: (values: Values) => A;
  /** An entity as the aggregate's state, in the tenant given. */
  readonly toInstance: (entity: A, tenantId: Tenancy.TenantId) => Type.Instance<T>;
  /** The aggregate's state at a version as the entity. */
  readonly fromInstance: (instance: Type.Instance<T>, version: DomainRepository.Version) => A;
}

/** An entity version (from 1) as effect-domain's (from 0). */
const toKernelVersion = (version: number): DomainRepository.Version => BigInt(version) - 1n;

/** An effect-domain version (from 0) as an entity's (from 1). */
const fromKernelVersion = (version: DomainRepository.Version): number => Number(version) + 1;

/** What {@link make} reads of an entity schema, its field types erased. */
interface ErasedSchema extends Schema.Codec<Audit.Audited, unknown> {
  readonly fields: Fields;
  readonly make: (input: Values) => Audit.Audited;
}

/** A type with no traits, its fields erased. */
type ErasedType = Type.Type<string, Schema.Struct.Fields>;

/** The natural key an entity is stored under. */
export interface Key<A, K extends string> {
  /** The key's codec. */
  readonly schema: Schema.Codec<K, string>;
  /** An entity's key. */
  // A method, so that `make`'s erased implementation accepts every entity's.
  of(this: void, entity: A): K;
}

/** What {@link make} takes besides the schema. */
export interface Options<A, K extends string, Events extends ReadonlyArray<DomainEvent.Any>> {
  /** The events the aggregate's own commands may record; none by default. */
  readonly events?: Events;
  /** The key it is stored under, for an entity a natural key identifies; its id by default. */
  readonly key?: Key<A, K>;
}

/**
 * An entity's effect-domain type and aggregate, from its schema: a
 * `Schema.Class` or `Schema.Struct` with an `id` and an `audit` field.
 *
 * It is stored under its id, or under `key`, for an entity a natural key
 * identifies. Call it once per entity, at module level.
 *
 * @example
 * ```ts
 * import * as Decision from "@thomasfosterau/effect-domain/Decision";
 * import * as Type from "@thomasfosterau/effect-domain/Type";
 * import { Effect, Layer, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as Entity from "@thomasfosterau/effect-biz/Entity";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Memory from "@thomasfosterau/effect-biz/Memory";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 *
 * const Task = Schema.Struct({
 *   id: Schema.String,
 *   title: Schema.String,
 *   done: Schema.Boolean,
 *   audit: Audit.AuditFields,
 * });
 *
 * const Completed = DomainEvent.make("work.task.completed", Schema.Struct({ taskId: Schema.String }));
 *
 * const TaskEntity = Entity.make("Task", Task, { events: [Completed] });
 *
 * // A command of the domain's own, decided purely.
 * class Complete extends Schema.TaggedClass<Complete>()("Complete", {}) {}
 *
 * const tasks = TaskEntity.aggregate.handles(Complete, (task, _, { id }) =>
 *   Effect.succeed(
 *     task.fields.done
 *       ? Decision.unchanged
 *       : Decision.accept(Type.patch(task, { done: true }), [Completed.happened({ taskId: id })]),
 *   ),
 * );
 *
 * const program = Effect.gen(function* () {
 *   const store = yield* Memory.makeStore<string, typeof Task.Type>();
 *   const repository = Memory.repository(store, TaskEntity);
 *   yield* repository.insert({ id: "t1", title: "Call back", done: false, audit: yield* Audit.created });
 *   const done = yield* UnitOfWork.transaction(repository.execute(tasks, "t1", new Complete()));
 *   return [done.done, done.audit.version];
 * });
 *
 * const layer = Layer.mergeAll(UnitOfWork.layerMemory, EventRecorder.layer).pipe(
 *   Layer.provide([Outbox.layerMemory, Id.layerSequential]),
 * );
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const result = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(tenant),
 *     Actor.withActor(Actor.system("example")),
 *   ),
 * );
 * console.log(result); // [true, 2]
 * ```
 */
export function make<
  const Name extends string,
  A extends Audit.Audited,
  F extends Fields,
  const Events extends ReadonlyArray<DomainEvent.Any> = readonly [],
  K extends string = A["id"],
>(
  name: Name,
  schema: EntitySchema<A, F>,
  options?: Options<A, K, Events>,
): Entity<A, K, TypeOf<Name, F>, DomainEvent.MessageOf<Events[number]>>;
export function make(
  name: string,
  schema: ErasedSchema,
  options: Options<Audit.Audited, string, ReadonlyArray<DomainEvent.Any>> = {},
  // The overload's type cannot be named from the erased one: it is invariant.
): Entity<Audit.Audited, string, any, DomainEvent.MessageOf<DomainEvent.Any>> {
  const own: Schema.Struct.Fields = Struct.omit(schema.fields, ["audit"]);
  const type: ErasedType = Type.make(name, {
    fields: { ...own, ...DomainTenancy.fields, ...DomainAudit.fields, ...Archive.fields },
  });
  const key: Schema.Codec<string, string> = options.key?.schema ?? schema.fields.id;
  /** The entity's own field values: everything but its audit fields. */
  const valuesOf = (entity: Values) => Record.filter(entity, (_, field) => Record.has(own, field));
  const toInstance = (entity: Audit.Audited, tenantId: string): Type.Instance<ErasedType> =>
    Type.of(type, {
      ...valuesOf({ ...entity }),
      tenantId,
      createdAt: entity.audit.createdAt,
      createdBy: Option.some(entity.audit.createdBy),
      updatedAt: entity.audit.updatedAt,
      updatedBy: Option.some(entity.audit.updatedBy),
      archivedAt: entity.audit.archivedAt,
    });
  const refused = (id: string, from: string, command: string) =>
    new BizError.InvalidTransition({ entity: name, id, from, command });
  const aggregate = Aggregate.forRoot(type, {
    partition: Aggregate.partition(Ontology.make([type]), { roots: [type] }),
    id: key,
    events: Array.map(options.events ?? [], (event) => event.message),
  })
    .creates(Schema.TaggedStruct("Create", { entity: schema }), ({ entity }) =>
      // The tenant and the stamps are the kernel's to fill: it replaces these.
      Effect.succeed(Decision.accept(toInstance(entity, ""))),
    )
    .handles(Schema.TaggedStruct("Update", { entity: schema }), (state, { entity }) =>
      Effect.succeed(
        Decision.accept(Type.patch(state, Record.remove(valuesOf({ ...entity }), "id"))),
      ),
    )
    .handles(Archive.Archive, (state, _, { id }) =>
      Archive.isActive(type, state)
        ? Effect.succeed(Decision.accept(state))
        : Effect.fail(refused(id, "archived", "archive")),
    )
    .handles(Archive.Restore, (state, _, { id }) =>
      Archive.isActive(type, state)
        ? Effect.fail(refused(id, "active", "restore"))
        : Effect.succeed(Decision.accept(state)),
    );
  return {
    name,
    schema,
    key,
    keyOf: options.key?.of ?? ((entity) => entity.id),
    type,
    aggregate,
    make: (values) => schema.make(values),
    toInstance,
    fromInstance: ({ fields }, version) => {
      const stamps = readStamps(fields);
      return schema.make({
        ...valuesOf(fields),
        audit: new Audit.AuditFields({
          createdAt: stamps.createdAt,
          createdBy: stamps.createdBy.value,
          updatedAt: stamps.updatedAt,
          updatedBy: stamps.updatedBy.value,
          version: fromKernelVersion(version),
          archivedAt: stamps.archivedAt,
        }),
      });
    },
  };
}

/** A `Some` actor id: every write here names its actor. */
const StampedActor = Schema.Struct({ value: Schema.NonEmptyString });

/** The stamps of an instance. */
const Stamps = Schema.Struct({
  createdAt: Schema.DateTimeUtc,
  createdBy: StampedActor,
  updatedAt: Schema.DateTimeUtc,
  updatedBy: StampedActor,
  archivedAt: Schema.Option(Schema.DateTimeUtc),
});

const readStamps = Schema.decodeUnknownSync(Schema.toType(Stamps));

/** One write of an entity: the row to store under its key, and the version it replaces. */
export interface Write<A, K extends string> {
  /** The key the row is stored under. */
  readonly key: K;
  /** The version the stored row must still be at when the batch commits: 0 for no row yet. */
  readonly expected: number;
  /** The row to store. */
  readonly row: A;
}

/** What a store provides for {@link repository} to be built on it. */
export interface Storage<A, K extends string> {
  /** The tenant's committed row under this key. */
  readonly load: (
    tenantId: Tenancy.TenantId,
    key: K,
  ) => Effect.Effect<Option.Option<A>, BizError.Unavailable>;
  /** Stages a version-guarded write into the open transaction. */
  readonly stage: (
    tenantId: Tenancy.TenantId,
    write: Write<A, K>,
  ) => Effect.Effect<void, never, UnitOfWork.InTransaction>;
  /** The store's own transaction (`UnitOfWork.once`), which a write outside any other runs in. */
  readonly transaction: UnitOfWork.UnitOfWork["Service"];
}

/** What a command run through {@link Repository.execute} fails with, besides its own rejections. */
export type Failure =
  | BizError.NotFound
  | BizError.AlreadyExists
  | BizError.ConcurrencyConflict
  | BizError.InvalidTransition
  | BizError.Unavailable;

/** The writes of a repository port over an entity, and the entity's own commands. */
export interface Repository<
  in out A extends Audit.Audited,
  in out K extends string,
  in out T extends Type.Any,
  in out Event extends Aggregate.Tagged,
> extends Pick<Port.Port<A, K>, "insert" | "update" | "archive" | "restore"> {
  /**
   * Runs a command of the entity's aggregate (with a domain module's own
   * handlers added) on the entity under `key`, and records the events its
   * decision carries. `version`, when given, is the one the caller loaded:
   * another stored version is `ConcurrencyConflict`. Returns the entity as
   * stored.
   */
  readonly execute: <C extends Aggregate.Tagged, Rejection>(
    aggregate: Aggregate.Aggregate<T["name"], K, Type.Instance<T>, Event, C, Rejection>,
    key: K,
    command: C,
    version?: number,
  ) => Effect.Effect<A, Rejection | Failure, Port.WriteContext | EventRecorder.EventRecorder>;
}

/** effect-domain's failures of a command, which {@link translate} turns into this family's. */
const KernelFailure = Schema.Union([
  Errors.AggregateNotFound,
  Errors.AggregateAlreadyExists,
  Errors.ConstraintViolated,
  Errors.CrossTenantAccess,
  Errors.InstanceArchived,
  Errors.StaleVersion,
  Errors.VersionConflict,
  Errors.StoredStateInvalid,
  Errors.TransientFailure,
]);

type KernelFailure = typeof KernelFailure.Type;

const isKernelFailure = Schema.is(KernelFailure);

/**
 * A kernel failure as this family's error. Another tenant's entity is
 * `NotFound`, never named as such; a store that cannot be reached is `Unavailable`, and
 * any other storage failure a defect.
 */
const translate = (failure: KernelFailure): Effect.Effect<never, Failure> =>
  Match.valueTags(failure, {
    AggregateNotFound: ({ aggregate, id }) =>
      Effect.fail(new BizError.NotFound({ entity: aggregate, id })),
    CrossTenantAccess: ({ aggregate, id }) =>
      Effect.fail(new BizError.NotFound({ entity: aggregate, id })),
    AggregateAlreadyExists: ({ aggregate, id }) =>
      Effect.fail(new BizError.AlreadyExists({ entity: aggregate, key: id })),
    InstanceArchived: ({ aggregate, id, command }) =>
      Effect.fail(
        new BizError.InvalidTransition({
          entity: aggregate,
          id,
          from: "archived",
          command: String.uncapitalize(command),
        }),
      ),
    StaleVersion: ({ aggregate, id, expected, actual }) =>
      Effect.fail(
        new BizError.ConcurrencyConflict({
          entity: aggregate,
          id,
          expected: fromKernelVersion(expected),
          actual: fromKernelVersion(actual),
        }),
      ),
    ConstraintViolated: Effect.die,
    VersionConflict: Effect.die,
    StoredStateInvalid: Effect.die,
    TransientFailure: (transient) => Effect.fail(UnitOfWork.failureOf(transient)),
  });

/** effect-domain's outbox for the entity's own four commands, which record nothing. */
const noEvents = DomainOutbox.Outbox.of({
  record: (entry) => Effect.die(`${entry.aggregate}'s built-in commands record no events`),
});

/**
 * The writes of an entity's `Repository.Port` over a store, each one command
 * of its aggregate run by effect-domain, joined to the open transaction or
 * committed at once outside one.
 */
export const repository = <
  A extends Audit.Audited,
  K extends string,
  T extends Type.Any,
  Event extends Aggregate.Tagged,
>(
  entity: Entity<A, K, T, Event>,
  storage: Storage<A, K>,
): Repository<A, K, T, Event> => {
  /** effect-domain's repository port over the tenant's rows. */
  const portOf = (
    tenantId: Tenancy.TenantId,
  ): DomainRepository.Repository<K, Type.Instance<T>> => ({
    load: (key) =>
      Effect.mapBoth(storage.load(tenantId, key), {
        onFailure: UnitOfWork.toTransient,
        onSuccess: Option.map((row) => ({
          state: entity.toInstance(row, tenantId),
          version: toKernelVersion(row.audit.version),
        })),
      }),
    save: ({ id, expected, state }) => {
      const replaced = Option.match(expected, { onNone: () => 0, onSome: fromKernelVersion });
      const version = toKernelVersion(replaced + 1);
      return Effect.as(
        storage.stage(tenantId, {
          key: id,
          expected: replaced,
          row: entity.fromInstance(state, version),
        }),
        version,
      );
    },
  });
  /** Runs `work` in the open transaction or one of its own, its kernel failures translated. */
  const settle = <B, Rejection, Requires>(
    work: Effect.Effect<B, Rejection | KernelFailure, Requires>,
  ): Effect.Effect<B, Rejection | Failure, Exclude<Requires, UnitOfWork.InTransaction>> =>
    UnitOfWork.within(storage.transaction, Effect.catchIf(work, isKernelFailure, translate));
  /** Runs one command as the current tenant and actor, its events going to `outbox`. */
  const run = <C extends Aggregate.Tagged, Rejection>(
    aggregate: Aggregate.Aggregate<T["name"], K, Type.Instance<T>, Event, C, Rejection>,
    key: K,
    command: C,
    version: Option.Option<number>,
    outbox: DomainOutbox.Outbox["Service"],
  ): Effect.Effect<A, Rejection | Failure, Port.WriteContext> =>
    Effect.gen(function* () {
      const tenantId = yield* Tenancy.currentTenant;
      const actor = yield* Actor.current;
      const executed = yield* Option.match(version, {
        onNone: () => Aggregate.execute(aggregate, key, command),
        onSome: (loaded) =>
          Aggregate.execute(aggregate, key, command, { expected: toKernelVersion(loaded) }),
      }).pipe(
        Effect.provideService(entity.aggregate.Repository, portOf(tenantId)),
        Effect.provideService(DomainOutbox.Outbox, outbox),
        DomainTenancy.withTenant(tenantId),
        DomainAudit.withActor(actor.id),
        settle,
      );

      return entity.fromInstance(executed.state, executed.version);
    });
  /** Runs one of the entity's own commands on the stored entity at `version`. */
  const revise = (key: K, version: number, command: Command<A>) =>
    run(entity.aggregate, key, command, Option.some(version), noEvents).pipe(
      Effect.catchTag("AlreadyExists", Effect.die),
    );
  /**
   * Creates an entity, decided on its own creation stamps, not on the clock,
   * so the caller's entity is exactly what is stored.
   */
  const create = (row: A) =>
    Effect.gen(function* () {
      const key = entity.keyOf(row);
      const tenantId = yield* Tenancy.currentTenant;
      const port = portOf(tenantId);
      const commit = {
        at: row.audit.createdAt,
        actor: Option.some(row.audit.createdBy),
        tenant: Option.some<string>(tenantId),
      };
      yield* Effect.gen(function* () {
        const current = yield* port.load(key);
        const decision = yield* Aggregate.decide(
          entity.aggregate,
          key,
          { _tag: "Create", entity: row },
          Option.map(current, ({ state }) => state),
          commit,
        );
        if (!Decision.isUnchanged(decision)) {
          yield* port.save({
            id: key,
            expected: Option.none(),
            state: decision.state,
            change: {
              action: "create",
              at: commit.at,
              actor: commit.actor,
              details: History.noDetails,
            },
          });
        }
      }).pipe(settle, Effect.catchTags({ NotFound: Effect.die, InvalidTransition: Effect.die }));
    });
  return {
    insert: (row) =>
      row.audit.version === 1
        ? create(row)
        : Effect.fail(
            new BizError.ConcurrencyConflict({
              entity: entity.name,
              id: entity.keyOf(row),
              expected: 1,
              actual: row.audit.version,
            }),
          ),
    update: (row) => revise(entity.keyOf(row), row.audit.version, { _tag: "Update", entity: row }),
    archive: (key, version) => revise(key, version, new Archive.Archive()),
    restore: (key, version) => revise(key, version, new Archive.Restore()),
    execute: (aggregate, key, command, version) =>
      Effect.flatMap(EventRecorder.domainOutbox, (outbox) =>
        run(aggregate, key, command, Option.fromUndefinedOr(version), outbox),
      ),
  };
};
