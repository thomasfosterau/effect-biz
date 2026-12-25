import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as PaymentTerms from "../../src/payment-terms/PaymentTerms.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of payment terms on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(PaymentTerms.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_payment_terms" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "instalments" text NOT NULL,
          "early_payment" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_payment_terms_tenant_idx" ON "effect_biz_payment_terms" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payment_terms_name_idx" ON "effect_biz_payment_terms" ("tenant_id", "name", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payment_terms_code_key" ON "effect_biz_payment_terms" ("tenant_id", (lower("code")))",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of payment terms on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(PaymentTerms.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_payment_terms" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "instalments" jsonb NOT NULL,
          "early_payment" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_payment_terms_tenant_idx" ON "effect_biz_payment_terms" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payment_terms_name_idx" ON "effect_biz_payment_terms" ("tenant_id", "name" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payment_terms_code_key" ON "effect_biz_payment_terms" ("tenant_id", (lower("code")))",
          ],
        ]
      `);
    }),
  );
});
