import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Imports from "../../src/imports/Imports.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of imports on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Imports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_imports_mappings" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "name" text NOT NULL,
          "importer" text NOT NULL,
          "columns" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_imports_jobs" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "importer" text NOT NULL,
          "source" text NOT NULL,
          "file_name" text NOT NULL,
          "delimiter" text NOT NULL,
          "columns" text NOT NULL,
          "on_change" text NOT NULL,
          "status" text NOT NULL,
          "pass" integer NOT NULL,
          "row_count" integer NOT NULL,
          "done" integer NOT NULL,
          "counts" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_imports_problems" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "import_job_id" text NOT NULL,
          "pass" integer NOT NULL,
          "line" integer NOT NULL,
          "column_name" text,
          "field" text,
          "code" text NOT NULL,
          "message" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_imports_references" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "scope_id" text NOT NULL,
          "importer" text NOT NULL,
          "source" text NOT NULL,
          "source_key" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "digest" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_imports_mappings_tenant_idx" ON "effect_biz_imports_mappings" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_imports_mappings_name_idx" ON "effect_biz_imports_mappings" ("tenant_id", "name", "id")",
            "CREATE INDEX "effect_biz_imports_mappings_importer_idx" ON "effect_biz_imports_mappings" ("tenant_id", "importer", "id")",
            "CREATE INDEX "effect_biz_imports_jobs_tenant_idx" ON "effect_biz_imports_jobs" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_imports_jobs_company_id_idx" ON "effect_biz_imports_jobs" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_imports_problems_job_idx" ON "effect_biz_imports_problems" ("tenant_id", "import_job_id", "pass", "line", "id")",
            "CREATE INDEX "effect_biz_imports_references_tenant_idx" ON "effect_biz_imports_references" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_imports_references_entity_id_idx" ON "effect_biz_imports_references" ("tenant_id", "entity_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_imports_references_source_key" ON "effect_biz_imports_references" ("tenant_id", "scope_id", "importer", "source", "source_key")",
          ],
          [
            "ALTER TABLE "effect_biz_imports_problems" ADD COLUMN "matches" text",
            "CREATE TABLE "effect_biz_imports_choices" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "import_job_id" text NOT NULL,
          "line" integer NOT NULL,
          "choice" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE UNIQUE INDEX "effect_biz_imports_choices_line_key" ON "effect_biz_imports_choices" ("tenant_id", "import_job_id", "line")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of imports on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Imports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_imports_mappings" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "name" text NOT NULL,
          "importer" text NOT NULL,
          "columns" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_imports_jobs" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "importer" text NOT NULL,
          "source" text NOT NULL,
          "file_name" text NOT NULL,
          "delimiter" text NOT NULL,
          "columns" jsonb NOT NULL,
          "on_change" text NOT NULL,
          "status" text NOT NULL,
          "pass" integer NOT NULL,
          "row_count" integer NOT NULL,
          "done" integer NOT NULL,
          "counts" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_imports_problems" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "import_job_id" uuid NOT NULL,
          "pass" integer NOT NULL,
          "line" integer NOT NULL,
          "column_name" text,
          "field" text,
          "code" text NOT NULL,
          "message" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_imports_references" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "scope_id" uuid NOT NULL,
          "importer" text NOT NULL,
          "source" text NOT NULL,
          "source_key" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "digest" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_imports_mappings_tenant_idx" ON "effect_biz_imports_mappings" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_imports_mappings_name_idx" ON "effect_biz_imports_mappings" ("tenant_id", "name" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_imports_mappings_importer_idx" ON "effect_biz_imports_mappings" ("tenant_id", "importer" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_imports_jobs_tenant_idx" ON "effect_biz_imports_jobs" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_imports_jobs_company_id_idx" ON "effect_biz_imports_jobs" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_imports_problems_job_idx" ON "effect_biz_imports_problems" ("tenant_id", "import_job_id", "pass", "line", "id")",
            "CREATE INDEX "effect_biz_imports_references_tenant_idx" ON "effect_biz_imports_references" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_imports_references_entity_id_idx" ON "effect_biz_imports_references" ("tenant_id", "entity_id" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_imports_references_source_key" ON "effect_biz_imports_references" ("tenant_id", "scope_id", "importer", "source", "source_key")",
          ],
          [
            "ALTER TABLE "effect_biz_imports_problems" ADD COLUMN "matches" jsonb",
            "CREATE TABLE "effect_biz_imports_choices" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "import_job_id" uuid NOT NULL,
          "line" integer NOT NULL,
          "choice" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE UNIQUE INDEX "effect_biz_imports_choices_line_key" ON "effect_biz_imports_choices" ("tenant_id", "import_job_id", "line")",
          ],
        ]
      `);
    }),
  );
});
