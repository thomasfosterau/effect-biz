import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tax from "../../src/tax/Tax.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of tax on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Tax.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_tax_codes" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "use" text NOT NULL,
          "kind" text NOT NULL,
          "rates" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_tax_settings" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "basis" text NOT NULL,
          "rules" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_tax_codes_tenant_idx" ON "effect_biz_tax_codes" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_tax_codes_code_key" ON "effect_biz_tax_codes" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_tax_settings_tenant_idx" ON "effect_biz_tax_settings" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_tax_settings_company_key" ON "effect_biz_tax_settings" ("tenant_id", "company_id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of tax on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Tax.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_tax_codes" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "use" text NOT NULL,
          "kind" text NOT NULL,
          "rates" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_tax_settings" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "basis" text NOT NULL,
          "rules" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_tax_codes_tenant_idx" ON "effect_biz_tax_codes" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_tax_codes_code_key" ON "effect_biz_tax_codes" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_tax_settings_tenant_idx" ON "effect_biz_tax_settings" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_tax_settings_company_key" ON "effect_biz_tax_settings" ("tenant_id", "company_id")",
          ],
        ]
      `);
    }),
  );
});
