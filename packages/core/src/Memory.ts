/**
 * The in-memory store domain modules build their in-memory repository
 * layers on: a tenant-partitioned `TxRef` of maps, written through
 * `./UnitOfWork`.
 *
 * A {@link Store} holds every tenant's rows, keyed by id; a call reads and
 * writes only the rows of the `Tenancy.TenantContext` it runs under.
 * {@link put} is the one write primitive: a write of one row guarded by the
 * version it must still be at, staged into the open
 * `UnitOfWork.transaction`'s batch (or committed at once outside one). A
 * batch commits in one `Effect.tx`, so its writes to several stores apply
 * all or none, and of two writes from the same version exactly one commits
 * (the shape every command has). {@link Log} is an append-only
 * companion store, the shape of an outbox. Reads see committed rows only:
 * a transaction does not read its own staged writes. {@link repository}
 * builds a whole `Repository.Port` from a store; a domain module adds its
 * own methods over the same store.
 *
 * See {@link repository} for an example.
 *
 * @module
 */

import type * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import type * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as TxRef from "effect/TxRef";
import type * as Audit from "./Audit.js";
import * as BizError from "./BizError.js";
import * as Entity from "./Entity.js";
import * as Query from "./Query.js";
import type * as Repository from "./Repository.js";
import * as Tenancy from "./Tenancy.js";
import * as UnitOfWork from "./UnitOfWork.js";

/** One tenant's rows, by id. */
export type Rows<I extends string, A> = HashMap.HashMap<I, A>;

/** Every tenant's rows: what a {@link Store} holds. */
export type Partitions<I extends string, A> = HashMap.HashMap<Tenancy.TenantId, Rows<I, A>>;

/** An in-memory, tenant-partitioned store of entities `A` with ids `I`. */
export interface Store<I extends string, A> {
  /** The rows of every tenant, transactional so one batch can write several stores. */
  readonly partitions: TxRef.TxRef<Partitions<I, A>>;
}

/** An empty store. */
export const makeStore = <I extends string, A>(): Effect.Effect<Store<I, A>> =>
  Effect.map(TxRef.make<Partitions<I, A>>(HashMap.empty()), (partitions) => ({ partitions }));

const rowsOf = <I extends string, A>(
  partitions: Partitions<I, A>,
  tenantId: Tenancy.TenantId,
): Rows<I, A> => Option.getOrElse(HashMap.get(partitions, tenantId), () => HashMap.empty());

/** The current tenant's committed rows (never the writes a transaction has staged). */
export const rows = <I extends string, A>(
  store: Store<I, A>,
): Effect.Effect<Rows<I, A>, never, Tenancy.TenantContext> =>
  Effect.zipWith(Tenancy.currentTenant, TxRef.get(store.partitions), (tenantId, partitions) =>
    rowsOf(partitions, tenantId),
  );

/** Stages an in-memory write into the open transaction, or commits it at once outside one. */
const stage = (write: UnitOfWork.MemoryWrite): Effect.Effect<void, UnitOfWork.CommitFailure> =>
  UnitOfWork.stage(UnitOfWork.memoryJournal, write, UnitOfWork.commitMemory);

/** A version-guarded write of one row, as {@link put} takes it. */
export interface Put<I extends string, A> {
  /** The entity kind a conflict names, e.g. `"Company"`. */
  readonly entity: string;
  /** The row's id. */
  readonly id: I;
  /** The version the row must be stored at when the write commits: 0 for no row yet (an insert). */
  readonly expected: number;
  /** The row to store in its place. */
  readonly row: A;
}

/**
 * Stages a version-guarded write of one row of the current tenant, through
 * `UnitOfWork`: inside a transaction it joins the transaction's batch,
 * outside one it commits at once. At commit, the stored row must still be at
 * `expected` (no row for 0), or the batch aborts with `ConcurrencyConflict`
 * and nothing in it is applied. An insert conflicts too when another tenant
 * holds a row with its id: an id is unique across tenants, as a SQL table's
 * primary key is. Decide (and refuse) before staging, against
 * the rows {@link rows} reads: the guard only re-checks the version.
 */
export const put = <I extends string, A extends Audit.Audited>(
  store: Store<I, A>,
  write: Put<I, A>,
): Effect.Effect<void, UnitOfWork.CommitFailure, Tenancy.TenantContext> =>
  Effect.flatMap(Tenancy.currentTenant, (tenantId) => stage(guardedPut(store, tenantId, write)));

/**
 * An in-memory, tenant-partitioned, append-only log of items `A`: the
 * shape an outbox takes, so a command can record what happened in the same
 * batch as its state change.
 */
export interface Log<A> {
  /** The items of every tenant, in the order appended. */
  readonly entries: TxRef.TxRef<HashMap.HashMap<Tenancy.TenantId, ReadonlyArray<A>>>;
}

/** An empty log. */
export const makeLog = <A>(): Effect.Effect<Log<A>> =>
  Effect.map(
    TxRef.make<HashMap.HashMap<Tenancy.TenantId, ReadonlyArray<A>>>(HashMap.empty()),
    (entries) => ({
      entries,
    }),
  );

/** The current tenant's committed items, in the order appended. */
export const entries = <A>(
  log: Log<A>,
): Effect.Effect<ReadonlyArray<A>, never, Tenancy.TenantContext> =>
  Effect.zipWith(Tenancy.currentTenant, TxRef.get(log.entries), (tenantId, all) =>
    Option.getOrElse(HashMap.get(all, tenantId), (): ReadonlyArray<A> => []),
  );

/**
 * Stages an append of `item` to the current tenant's log, through
 * `UnitOfWork` like {@link put}: it lands only if the transaction's batch
 * commits. An append has no guard of its own.
 */
export const append = <A>(
  log: Log<A>,
  item: A,
): Effect.Effect<void, UnitOfWork.CommitFailure, Tenancy.TenantContext> =>
  Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
    stage(
      TxRef.update(log.entries, (all) =>
        HashMap.modifyAt(all, tenantId, (items) =>
          Option.some(
            Array.append(
              Option.getOrElse(items, (): ReadonlyArray<A> => []),
              item,
            ),
          ),
        ),
      ),
    ),
  );

/** What {@link repository} takes besides the store and the entity: the searchable fields. */
export type Options<A> = Query.Options<A>;

/** Whether another tenant stores an entity with the write's id. */
const heldElsewhere = <I extends string, A extends Audit.Audited>(
  partitions: Partitions<I, A>,
  tenantId: Tenancy.TenantId,
  { id, row }: Put<I, A>,
): boolean =>
  HashMap.some(
    partitions,
    (others, owner) =>
      owner !== tenantId &&
      // Two tenants may store different entities under one natural key.
      Option.exists(HashMap.get(others, id), (stored) => stored.id === row.id),
  );

/** The version-guarded write of one row, for a transaction's batch: see {@link put}. */
const guardedPut = <I extends string, A extends Audit.Audited>(
  store: Store<I, A>,
  tenantId: Tenancy.TenantId,
  write: Put<I, A>,
): UnitOfWork.MemoryWrite =>
  Effect.flatMap(
    TxRef.modify(
      store.partitions,
      (partitions): [Result.Result<void, BizError.ConcurrencyConflict>, Partitions<I, A>] => {
        const current = rowsOf(partitions, tenantId);
        const actual = Option.match(HashMap.get(current, write.id), {
          onNone: () => 0,
          onSome: (stored) => stored.audit.version,
        });
        return actual === write.expected &&
          !(actual === 0 && heldElsewhere(partitions, tenantId, write))
          ? [
              Result.succeed(undefined),
              HashMap.set(partitions, tenantId, HashMap.set(current, write.id, write.row)),
            ]
          : [
              Result.fail(
                new BizError.ConcurrencyConflict({
                  entity: write.entity,
                  id: write.id,
                  expected: write.expected,
                  actual,
                }),
              ),
              partitions,
            ];
      },
    ),
    Effect.fromResult,
  );

/** A store as `./Entity` writes it. */
const storageOf = <I extends string, A extends Audit.Audited>(
  store: Store<I, A>,
  entity: string,
): Entity.Storage<A, I> => ({
  load: (tenantId, key) =>
    Effect.map(TxRef.get(store.partitions), (partitions) =>
      HashMap.get(rowsOf(partitions, tenantId), key),
    ),
  stage: (tenantId, { key, expected, row }) =>
    Transaction.stage(
      UnitOfWork.memoryJournal,
      guardedPut(store, tenantId, { entity, id: key, expected, row }),
    ),
  transaction: UnitOfWork.once(UnitOfWork.memoryJournal, UnitOfWork.commitMemory),
});

/**
 * A `Repository.Port` over a store: every method scoped to the current
 * tenant, `find` run by `Query.run`. Each write is a command of the
 * entity's effect-domain aggregate (`Entity.repository`), decided eagerly
 * against the committed rows (so a stale version or a used id fails at once,
 * with its own error) and staged like {@link put}, whose guard re-checks the
 * version at commit.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as Actor from "@thomasfosterau/effect-biz/Actor";
 * import * as Audit from "@thomasfosterau/effect-biz/Audit";
 * import * as Entity from "@thomasfosterau/effect-biz/Entity";
 * import * as Memory from "@thomasfosterau/effect-biz/Memory";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const Note = Schema.Struct({ id: Schema.String, text: Schema.String, audit: Audit.AuditFields });
 *
 * const NoteEntity = Entity.make("Note", Note);
 *
 * const program = Effect.gen(function* () {
 *   const store = yield* Memory.makeStore<string, typeof Note.Type>();
 *   const notes = Memory.repository(store, NoteEntity, { searchable: ["text"] });
 *   const audit = yield* Audit.created;
 *   yield* notes.insert({ id: "00000000-0000-7000-8000-000000000001", text: "Call back", audit });
 *   const page = yield* notes.find({ search: "call" });
 *   return page.items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const found = Effect.runSync(
 *   program.pipe(Tenancy.withTenant(tenant), Actor.withActor(Actor.system("example"))),
 * );
 * console.log(found); // 1
 * ```
 */
export const repository = <
  A extends Audit.Audited,
  I extends string,
  T extends Type.Any,
  Event extends Aggregate.Tagged,
>(
  store: Store<I, A>,
  entity: Entity.Entity<A, I, T, Event>,
  options: Options<A> = {},
): Repository.Port<A, I> & Entity.Repository<A, I, T, Event> => {
  const note = (read: ReadonlyArray<A>) =>
    UnitOfWork.noteReads(
      entity.name,
      Array.map(read, (row) => ({ id: entity.keyOf(row), version: row.audit.version })),
    );
  return {
    ...Entity.repository(entity, storageOf(store, entity.name)),
    get: (id) =>
      Effect.flatMap(rows(store), (current) =>
        Effect.fromOption(
          HashMap.get(current, id),
          () => new BizError.NotFound({ entity: entity.name, id }),
        ),
      ).pipe(Effect.tap((row) => note([row]))),
    getMany: (ids) =>
      Effect.map(rows(store), (current) =>
        Array.getSomes(
          Array.map(Array.dedupe(Array.fromIterable(ids)), (id) => HashMap.get(current, id)),
        ),
      ).pipe(Effect.tap(note)),
    find: (query, request) =>
      Effect.flatMap(rows(store), (current) =>
        Effect.fromResult(Query.run(HashMap.values(current), query, request, options)),
      ).pipe(Effect.tap(({ items }) => note(items))),
  };
};
