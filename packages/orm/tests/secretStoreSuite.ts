import { layer } from "@effect/vitest";
import * as Encryption from "@thomasfosterau/effect-biz/Encryption";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect } from "vite-plus/test";
import * as Storage from "../src/SecretStore.ts";
import * as Migrator from "../src/sql/Migrator.ts";
import * as Tables from "../src/sql/Tables.ts";
import type { On } from "./databases.ts";

const tenantId = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
const other = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ac");

/** 32 bytes that are all the same, in Base64. */
const keyOf = (byte: number) => Redacted.make(Base64.encode(new Uint8Array(32).fill(byte)));

const old = Encryption.layer({ current: "old", keys: { old: keyOf(1) } });
const both = Encryption.layer({ current: "new", keys: { old: keyOf(1), new: keyOf(2) } });
const only = Encryption.layer({ current: "new", keys: { new: keyOf(2) } });

/** Runs on a server that has these keys. */
const under =
  <E>(keys: Layer.Layer<Encryption.Encryption, E>) =>
  <A, E2, R>(self: Effect.Effect<A, E2, R>) =>
    Layer.build(Layer.provideMerge(Storage.layer, Layer.orDie(keys))).pipe(
      Effect.flatMap((context) => Effect.provideContext(self, context)),
      Effect.scoped,
    );

const put = (secret: string) =>
  Effect.gen(function* () {
    const store = yield* SecretStore.SecretStore;
    const reference = yield* SecretStore.newRef;
    yield* store.put(reference, Redacted.make(secret));

    return reference;
  });

const read = (reference: SecretStore.SecretRef) =>
  SecretStore.SecretStore.use((store) => store.get(reference)).pipe(
    Effect.map(Option.map(Redacted.value)),
  );

/** What the table holds for the tenant, as anybody who reads the database sees it. */
const stored = Effect.flatMap(
  Effect.all([SqlClient.SqlClient, Tables.name("secrets")], { concurrency: 1 }),
  ([sql, table]) =>
    sql<{
      readonly reference: string;
      readonly ciphertext: string;
    }>`SELECT * FROM ${sql(table)} WHERE tenant_id = ${tenantId}`,
);

const overwrite = (reference: string, ciphertext: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = yield* Tables.name("secrets");
    yield* sql`UPDATE ${sql(table)} SET ciphertext = ${ciphertext} WHERE tenant_id = ${tenantId} AND reference = ${reference}`;
  });

/** The store of secrets, on one database. */
export const secretStoreSuite = <E>({ name, database, guard }: On<E>): void => {
  const migrated = Layer.effectDiscard(Effect.orDie(Migrator.run([Storage.module]))).pipe(
    Layer.provideMerge(Layer.merge(database, Id.layer)),
  );

  layer(Storage.layer.pipe(Layer.provide(Layer.orDie(old)), Layer.provideMerge(migrated)), {
    buildPerTest: true,
    excludeTestServices: true,
  })(`the secret store's contract, ${name}`, (it) => {
    Array.forEach(Testing.secretStoreContract(), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
  });

  layer(migrated, { buildPerTest: true, excludeTestServices: true })(
    `the secret store, ${name}`,
    (it) => {
      const inTenant = Tenancy.withTenant(tenantId);

      it.effect("stores no secret in plain text, and refuses one that was moved", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const mine = yield* put("hunter2");
          const yours = yield* put("swordfish");
          const rows = yield* stored;
          expect(rows).toHaveLength(2);
          expect(Array.flatMap(rows, Record.values).join()).not.toMatch(/hunter2|swordfish/);
          const moved = Array.filter(rows, ({ reference }) => reference === yours);
          yield* Effect.forEach(moved, ({ ciphertext }) => overwrite(mine, ciphertext), {
            concurrency: 1,
          });
          const exit = yield* Effect.exit(read(mine));
          expect(Exit.hasDies(exit)).toBe(true);
          expect(String(exit)).not.toContain("swordfish");
          expect(yield* read(yours)).toEqual(Option.some("swordfish"));
        }).pipe(under(old), inTenant),
      );

      it.effect("is done with an old key once every secret is encrypted again", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          // More than a page, and another tenant's.
          const secrets = Array.makeBy(101, (index) => `secret ${index}`);
          const references = yield* Effect.forEach(secrets, put, { concurrency: 1 }).pipe(
            under(old),
          );
          const others = yield* put("another tenant's").pipe(under(old), Tenancy.withTenant(other));
          const newer = yield* put("newer").pipe(under(both));

          const first = yield* Storage.reencrypt.pipe(under(both));
          expect(first).toEqual({ count: 101, refused: [] });
          const second = yield* Storage.reencrypt.pipe(under(both));
          expect(second).toEqual({ count: 0, refused: [] });

          const values = yield* Effect.forEach([...references, newer], read, {
            concurrency: 1,
          }).pipe(under(only));
          expect(Array.getSomes(values)).toEqual([...secrets, "newer"]);
          expect(Exit.hasDies(yield* Effect.exit(read(others).pipe(under(only))))).toBe(true);
        }).pipe(inTenant),
      );

      it.effect("encrypts the rest again when one can't be read", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const broken = yield* put("one").pipe(under(old));
          const whole = yield* put("two").pipe(under(old));
          yield* overwrite(broken, "v1.AAAA");
          const result = yield* Storage.reencrypt.pipe(under(both));
          expect(result).toEqual({ count: 1, refused: [broken] });
          expect(yield* read(whole).pipe(under(only))).toEqual(Option.some("two"));
        }).pipe(inTenant),
      );

      it.effect("leaves a secret that was replaced while it was encrypted again", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const reference = yield* put("first").pipe(under(old));
          const overtaken = Effect.fnUntraced(function* () {
            const encryption = yield* Encryption.Encryption;
            const store = yield* SecretStore.SecretStore;
            const replace = Effect.orDie(store.put(reference, Redacted.make("second")));
            // Replaces the secret once it was read, and before it is written again.
            return yield* Effect.provideService(Storage.reencrypt, Encryption.Encryption, {
              ...encryption,
              decrypt: (encrypted, owner) =>
                Effect.tap(encryption.decrypt(encrypted, owner), () => replace),
            });
          });
          yield* overtaken().pipe(under(both));
          expect(yield* read(reference).pipe(under(only))).toEqual(Option.some("second"));
        }).pipe(inTenant),
      );
    },
  );
};
