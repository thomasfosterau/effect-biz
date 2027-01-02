/**
 * Core's `SecretStore` in the host's database: Postgres, SQLite or Cloudflare
 * D1. Each secret is encrypted by the host's `Encryption` before it is
 * stored, for its own reference, so that a copy of the database gives none
 * away, and one that is moved to another reference is refused.
 *
 * {@link module} is its table, for the host's `Migrator.run`, and
 * {@link layer} the store over it. {@link reencrypt} is for when a key is
 * replaced.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Dialect from "./sql/Dialect.js";
import type * as Migrator from "./sql/Migrator.js";
import * as SqlUnitOfWork from "./sql/SqlUnitOfWork.js";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Constraint from "@thomasfosterau/effect-orm/Constraint";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, asc, eq, gt, ne } from "@thomasfosterau/effect-orm/Expr";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Migrations from "./Migrations.js";
import * as Statements from "./Statements.js";
import * as Tables from "./Tables.js";

/** The table as it is now. */
const tables = Tables.make((declare) => {
  const secrets = declare.table(
    "secrets",
    {
      tenantId: declare.id(Tenancy.TenantId),
      reference: declare.text(SecretStore.SecretRef),
      keyName: declare.text(Encryption.Encrypted.fields.keyName),
      ciphertext: declare.text(Encryption.Encrypted.fields.ciphertext),
      storedAt: declare.timestamp(),
    },
    (secret) => [Constraint.primaryKey({ columns: [secret.tenantId, secret.reference] })],
  );
  return { secrets };
});

/** The store's table, for `Migrator.run`. It depends on no other module. */
export const module: Migrator.Module = Migrations.make({
  name: "secrets",
  dependsOn: [],
  versions: [
    { id: "0001_create_secrets", declared: Effect.map(tables, ({ secrets }) => [secrets]) },
  ],
});

/** The kind that every secret is encrypted for: what is stored decrypts for no other, so it never changes. */
const KIND = "Secret";

const ownerOf = (tenantId: Tenancy.TenantId, reference: SecretStore.SecretRef) => ({
  tenantId,
  kind: KIND,
  id: reference,
});

/** The tenant that a reference names. One that names none was not made by `SecretStore.newRef`. */
const tenantOf = (reference: SecretStore.SecretRef) =>
  Effect.orDie(Schema.decodeEffect(Tenancy.TenantId)(reference.slice(0, reference.indexOf("/"))));

/** Runs as the tenant that the reference names, which the database may hold each statement to. */
const onTenantOf = <A, E>(
  reference: SecretStore.SecretRef,
  run: (tenantId: Tenancy.TenantId) => Effect.Effect<A, E, Tenancy.TenantContext>,
) => Effect.flatMap(tenantOf(reference), (tenantId) => Tenancy.withTenant(run(tenantId), tenantId));

/** What reads and writes the table. */
const rowsOf = Effect.fnUntraced(function* () {
  const { secrets } = yield* tables;
  const client = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const db = yield* Effect.orDie(Client.make(Database.make("secrets", { secrets })));

  /** Commits at once, whatever unit of work is open: a secret is stored before what refers to it. */
  const write = (query: Statements.Query) =>
    Statements.statement(query).pipe(
      Effect.provideService(SqlClient.SqlClient, client),
      Effect.flatMap((statement) => committer.commit([SqlUnitOfWork.unguarded(statement)])),
      Effect.catchTag("ConcurrencyConflict", Effect.die),
    );

  return { db, secrets, write };
});

const make = Effect.fnUntraced(function* () {
  const { db, secrets, write } = yield* rowsOf();
  const encryption = yield* Encryption.Encryption;

  return SecretStore.SecretStore.of({
    put: (reference, secret) =>
      onTenantOf(
        reference,
        Effect.fnUntraced(function* (tenantId) {
          const encrypted = yield* encryption.encrypt(secret, ownerOf(tenantId, reference));
          const stored = { ...encrypted, storedAt: yield* DateTime.now };
          yield* write(
            db
              .insert(secrets)
              .values({ tenantId, reference, ...stored })
              .onConflictDoUpdate({ target: [secrets.tenantId, secrets.reference], set: stored }),
          );
        }),
      ),
    get: (reference) =>
      onTenantOf(reference, (tenantId) =>
        Statements.read(
          db
            .select({ keyName: secrets.keyName, ciphertext: secrets.ciphertext })
            .from(secrets)
            .where(and(eq(secrets.tenantId, tenantId), eq(secrets.reference, reference))),
        ).pipe(
          Effect.flatMap((found) =>
            Effect.forEach(
              found,
              (encrypted) => encryption.decrypt(encrypted, ownerOf(tenantId, reference)),
              { concurrency: 1 },
            ),
          ),
          Effect.map(Array.head),
          Effect.catchTag("Undecryptable", Effect.die),
        ),
      ),
    delete: (reference) =>
      onTenantOf(reference, (tenantId) =>
        write(
          db
            .deleteFrom(secrets)
            .where(and(eq(secrets.tenantId, tenantId), eq(secrets.reference, reference))),
        ),
      ),
  });
});

/**
 * Core's `SecretStore`, over the table that {@link module} makes, encrypted
 * by the host's `Encryption`.
 *
 * `put` and `delete` commit at once, even inside a unit of work, as they do
 * in a store that is not the database. A secret that was changed or moved in
 * the database, or whose key is gone, is a defect.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Option, Redacted } from "effect";
 * import { SqlClient } from "effect/sql";
 * import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as Storage from "@thomasfosterau/effect-biz-orm/SecretStore";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 *
 * const program = Effect.gen(function* () {
 *   yield* Migrator.run([Storage.module]);
 *   const secrets = yield* SecretStore.SecretStore;
 *   const ref = yield* SecretStore.newRef;
 *   yield* secrets.put(ref, Redacted.make("hunter2"));
 *   const sql = yield* SqlClient.SqlClient;
 *   const rows = yield* sql`SELECT * FROM effect_biz_secrets`;
 *   return [
 *     JSON.stringify(rows).includes("hunter2"),
 *     Option.map(yield* secrets.get(ref), Redacted.value),
 *   ];
 * });
 *
 * const result = Effect.flatMap(Encryption.generateKey, (key) =>
 *   program.pipe(
 *     Effect.provide(
 *       Storage.layer.pipe(
 *         // In an application, a key from its configuration.
 *         Layer.provide(Encryption.layer({ current: "2027-01", keys: { "2027-01": key } })),
 *         Layer.provideMerge(SqlUnitOfWork.layer()),
 *         Layer.provideMerge(Layer.merge(Testing.layerSqlite, Id.layer)), // your own database
 *       ),
 *     ),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *   ),
 * );
 * Effect.runPromise(result).then(([isPlain, secret]) => console.log(isPlain, secret));
 * // false { _id: "Option", _tag: "Some", value: "hunter2" }
 * ```
 */
export const layer: Layer.Layer<
  SecretStore.SecretStore,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer | Encryption.Encryption
> = Layer.effect(SecretStore.SecretStore, make());

/** What {@link reencrypt} did. */
export interface Reencrypted {
  /** How many secrets it encrypted again. */
  readonly count: number;
  /** The references whose secrets can't be decrypted, and were left as they are. */
  readonly refused: ReadonlyArray<SecretStore.SecretRef>;
}

/** How many secrets are read at a time. */
const PAGE = 100;

const reencryptOf = Effect.fn("SecretStore.reencrypt")(function* (tenantId: Tenancy.TenantId) {
  const { db, secrets, write } = yield* rowsOf();
  const encryption = yield* Encryption.Encryption;
  const current = yield* encryption.currentKey;

  /** Encrypts one again; gives its reference when it can't be decrypted. */
  const again = ({
    reference,
    keyName,
    ciphertext,
  }: Encryption.Encrypted & {
    readonly reference: SecretStore.SecretRef;
  }) =>
    Effect.gen(function* () {
      const owner = ownerOf(tenantId, reference);
      const secret = yield* encryption.decrypt({ keyName, ciphertext }, owner);
      // Only what was read is replaced: a secret that was stored meanwhile is newer.
      yield* write(
        db
          .update(secrets)
          .set(yield* encryption.encrypt(secret, owner))
          .where(
            and(
              eq(secrets.tenantId, tenantId),
              eq(secrets.reference, reference),
              eq(secrets.ciphertext, ciphertext),
            ),
          ),
      );

      return Option.none<SecretStore.SecretRef>();
    }).pipe(
      Effect.catchTag("Undecryptable", ({ reason }) =>
        Effect.as(
          Effect.logWarning("A secret can't be decrypted", { reference, keyName, reason }),
          Option.some(reference),
        ),
      ),
    );

  const from = (
    after: Option.Option<SecretStore.SecretRef>,
    done: Reencrypted,
  ): Effect.Effect<Reencrypted, BizError.Unavailable> =>
    Effect.gen(function* () {
      const page = yield* Statements.read(
        db
          .select({
            reference: secrets.reference,
            keyName: secrets.keyName,
            ciphertext: secrets.ciphertext,
          })
          .from(secrets)
          .where(
            and(
              eq(secrets.tenantId, tenantId),
              ne(secrets.keyName, current),
              ...Option.toArray(Option.map(after, (last) => gt(secrets.reference, last))),
            ),
          )
          .orderBy(asc(secrets.reference))
          .limit(PAGE),
      );
      const refused = Array.getSomes(yield* Effect.forEach(page, again, { concurrency: 1 }));
      const next = {
        count: done.count + page.length - refused.length,
        refused: [...done.refused, ...refused],
      };

      return yield* page.length < PAGE
        ? Effect.succeed(next)
        : from(
            Option.map(Array.last(page), ({ reference }) => reference),
            next,
          );
    });

  return yield* from(Option.none(), { count: 0, refused: [] });
});

/**
 * Encrypts the current tenant's secrets again, where they are under another
 * key than the current one. Once it has run for every tenant, and refused
 * nothing, no secret needs the old key.
 *
 * Make the new key the current one on every server first. It can run while
 * the application does, as a secret that is replaced or deleted meanwhile is
 * left alone, and it can be run again if it is cut short.
 */
export const reencrypt: Effect.Effect<
  Reencrypted,
  BizError.Unavailable,
  | Tenancy.TenantContext
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | Encryption.Encryption
> = Effect.flatMap(Tenancy.currentTenant, reencryptOf);
