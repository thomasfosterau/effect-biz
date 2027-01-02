import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Dimensions from "../../src/dimensions/Dimensions.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of dimensions on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Dimensions.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_dimensions" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "level" text NOT NULL,
          "valid_from" text,
          "valid_to" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_dimension_values" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "dimension_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "parent_id" text,
          "valid_from" text,
          "valid_to" text,
          "replaced_by_id" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_dimension_trees" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_dimensions_tenant_idx" ON "effect_biz_dimensions" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimensions_code_key" ON "effect_biz_dimensions" ("tenant_id", "code")",
            "CREATE INDEX "effect_biz_dimension_values_tenant_idx" ON "effect_biz_dimension_values" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimension_values_code_key" ON "effect_biz_dimension_values" ("tenant_id", "dimension_id", (lower("code")))",
          ],
          [
            "CREATE TABLE "effect_biz_dimension_settings" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "precedence" text NOT NULL,
          "defaults" text NOT NULL,
          "required" text NOT NULL,
          "combinations" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_dimension_defaults" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "dimensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_dimension_settings_tenant_idx" ON "effect_biz_dimension_settings" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimension_settings_company_key" ON "effect_biz_dimension_settings" ("tenant_id", "company_id")",
            "CREATE INDEX "effect_biz_dimension_defaults_tenant_idx" ON "effect_biz_dimension_defaults" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimension_defaults_entity_key" ON "effect_biz_dimension_defaults" ("tenant_id", "company_id", "entity_kind", "entity_id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of dimensions on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Dimensions.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_dimensions" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "level" text NOT NULL,
          "valid_from" text,
          "valid_to" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_dimension_values" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "dimension_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "parent_id" uuid,
          "valid_from" text,
          "valid_to" text,
          "replaced_by_id" uuid,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_dimension_trees" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_dimensions_tenant_idx" ON "effect_biz_dimensions" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimensions_code_key" ON "effect_biz_dimensions" ("tenant_id", "code")",
            "CREATE INDEX "effect_biz_dimension_values_tenant_idx" ON "effect_biz_dimension_values" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimension_values_code_key" ON "effect_biz_dimension_values" ("tenant_id", "dimension_id", (lower("code")))",
          ],
          [
            "CREATE TABLE "effect_biz_dimension_settings" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "precedence" jsonb NOT NULL,
          "defaults" jsonb NOT NULL,
          "required" jsonb NOT NULL,
          "combinations" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_dimension_defaults" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "dimensions" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_dimension_settings_tenant_idx" ON "effect_biz_dimension_settings" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimension_settings_company_key" ON "effect_biz_dimension_settings" ("tenant_id", "company_id")",
            "CREATE INDEX "effect_biz_dimension_defaults_tenant_idx" ON "effect_biz_dimension_defaults" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_dimension_defaults_entity_key" ON "effect_biz_dimension_defaults" ("tenant_id", "company_id", "entity_kind", "entity_id")",
          ],
        ]
      `);
    }),
  );
});
