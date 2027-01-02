import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Assets from "../../src/assets/Assets.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of assets on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Assets.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_assets" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "asset_number" text NOT NULL,
          "category" text NOT NULL,
          "description" text NOT NULL,
          "make" text,
          "model" text,
          "serial_number" text,
          "parent_id" text,
          "acquired_on" text,
          "cost" text,
          "warranty_ends_on" text,
          "insured_until" text,
          "status" text NOT NULL,
          "place" text,
          "custodian_id" text,
          "department_id" text,
          "placed_on" text NOT NULL,
          "disposal" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_asset_placements" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "asset_id" text NOT NULL,
          "asset_version" integer NOT NULL,
          "starts_on" text NOT NULL,
          "place" text,
          "custodian_id" text,
          "department_id" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_asset_registers" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_assets_tenant_idx" ON "effect_biz_assets" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_assets_category_idx" ON "effect_biz_assets" ("tenant_id", "category", "id")",
            "CREATE UNIQUE INDEX "effect_biz_assets_number_key" ON "effect_biz_assets" ("tenant_id", "company_id", "asset_number")",
            "CREATE INDEX "effect_biz_assets_serial_number_idx" ON "effect_biz_assets" ("tenant_id", (lower("serial_number"))) WHERE "serial_number" IS NOT NULL",
            "CREATE INDEX "effect_biz_assets_parent_id_idx" ON "effect_biz_assets" ("tenant_id", "parent_id") WHERE "parent_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_assets_custodian_id_idx" ON "effect_biz_assets" ("tenant_id", "custodian_id") WHERE "custodian_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_assets_department_id_idx" ON "effect_biz_assets" ("tenant_id", "department_id") WHERE "department_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_asset_placements_tenant_idx" ON "effect_biz_asset_placements" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_asset_placements_asset_version_key" ON "effect_biz_asset_placements" ("tenant_id", "asset_id", "asset_version")",
          ],
          [
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "merged" text",
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "receipt_line_id" text",
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "posting_id" text",
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "split_from_id" text",
            "CREATE UNIQUE INDEX "effect_biz_assets_receipt_line_id_key" ON "effect_biz_assets" ("tenant_id", "receipt_line_id") WHERE "receipt_line_id" IS NOT NULL",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of assets on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Assets.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_assets" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "asset_number" text NOT NULL,
          "category" text NOT NULL,
          "description" text NOT NULL,
          "make" text,
          "model" text,
          "serial_number" text,
          "parent_id" uuid,
          "acquired_on" text,
          "cost" jsonb,
          "warranty_ends_on" text,
          "insured_until" text,
          "status" text NOT NULL,
          "place" jsonb,
          "custodian_id" uuid,
          "department_id" uuid,
          "placed_on" text NOT NULL,
          "disposal" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_asset_placements" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "asset_id" uuid NOT NULL,
          "asset_version" integer NOT NULL,
          "starts_on" text NOT NULL,
          "place" jsonb,
          "custodian_id" uuid,
          "department_id" uuid,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_asset_registers" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_assets_tenant_idx" ON "effect_biz_assets" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_assets_category_idx" ON "effect_biz_assets" ("tenant_id", "category" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_assets_number_key" ON "effect_biz_assets" ("tenant_id", "company_id", "asset_number")",
            "CREATE INDEX "effect_biz_assets_serial_number_idx" ON "effect_biz_assets" ("tenant_id", (lower("serial_number"))) WHERE "serial_number" IS NOT NULL",
            "CREATE INDEX "effect_biz_assets_parent_id_idx" ON "effect_biz_assets" ("tenant_id", "parent_id") WHERE "parent_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_assets_custodian_id_idx" ON "effect_biz_assets" ("tenant_id", "custodian_id") WHERE "custodian_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_assets_department_id_idx" ON "effect_biz_assets" ("tenant_id", "department_id") WHERE "department_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_asset_placements_tenant_idx" ON "effect_biz_asset_placements" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_asset_placements_asset_version_key" ON "effect_biz_asset_placements" ("tenant_id", "asset_id", "asset_version")",
          ],
          [
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "merged" jsonb",
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "receipt_line_id" uuid",
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "posting_id" uuid",
            "ALTER TABLE "effect_biz_assets" ADD COLUMN "split_from_id" uuid",
            "CREATE UNIQUE INDEX "effect_biz_assets_receipt_line_id_key" ON "effect_biz_assets" ("tenant_id", "receipt_line_id") WHERE "receipt_line_id" IS NOT NULL",
          ],
        ]
      `);
    }),
  );
});
