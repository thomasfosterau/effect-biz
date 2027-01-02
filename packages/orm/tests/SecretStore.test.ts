/** Integration: the store of secrets, on SQLite and D1's batch commit, and the SQL of its table. */
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import * as SecretStore from "../src/SecretStore.ts";
import { batch, sqlite } from "./databases.ts";
import { sqlOf, writing } from "./migrating.ts";
import { secretStoreSuite } from "./secretStoreSuite.ts";

secretStoreSuite(sqlite);
secretStoreSuite(batch);

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of the secret store on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(SecretStore.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_secrets" (
          "tenant_id" text NOT NULL,
          "reference" text NOT NULL,
          "key_name" text NOT NULL,
          "ciphertext" text NOT NULL,
          "stored_at" text NOT NULL,
          CONSTRAINT "effect_biz_secrets_pkey" PRIMARY KEY ("tenant_id", "reference")
        )",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of the secret store on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(SecretStore.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_secrets" (
          "tenant_id" uuid NOT NULL,
          "reference" text NOT NULL,
          "key_name" text NOT NULL,
          "ciphertext" text NOT NULL,
          "stored_at" timestamptz NOT NULL,
          CONSTRAINT "effect_biz_secrets_pkey" PRIMARY KEY ("tenant_id", "reference")
        )",
          ],
        ]
      `);
    }),
  );
});
