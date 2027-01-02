import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Manufacturing from "../../src/manufacturing/Manufacturing.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of manufacturing on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Manufacturing.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_manufacturing_boms" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "variant_id" text NOT NULL,
          "product_id" text NOT NULL,
          "revision" integer NOT NULL,
          "status" text NOT NULL,
          "quantity" text NOT NULL,
          "is_phantom" integer NOT NULL,
          "components" text NOT NULL,
          "by_products" text NOT NULL,
          "note" text,
          "valid_from" text,
          "valid_until" text,
          "extensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_manufacturing_bom_uses" (
          "tenant_id" text NOT NULL,
          "bom_id" text NOT NULL,
          "variant_id" text NOT NULL
        )",
            "CREATE INDEX "effect_biz_manufacturing_boms_tenant_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_boms_variant_id_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "variant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_boms_product_id_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "product_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_boms_status_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "status", "id")",
            "CREATE UNIQUE INDEX "effect_biz_manufacturing_boms_revision_key" ON "effect_biz_manufacturing_boms" ("tenant_id", "company_id", "variant_id", "revision")",
            "CREATE INDEX "effect_biz_manufacturing_bom_uses_bom_idx" ON "effect_biz_manufacturing_bom_uses" ("tenant_id", "bom_id")",
            "CREATE INDEX "effect_biz_manufacturing_bom_uses_variant_idx" ON "effect_biz_manufacturing_bom_uses" ("tenant_id", "variant_id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of manufacturing on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Manufacturing.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_manufacturing_boms" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "variant_id" uuid NOT NULL,
          "product_id" uuid NOT NULL,
          "revision" integer NOT NULL,
          "status" text NOT NULL,
          "quantity" jsonb NOT NULL,
          "is_phantom" boolean NOT NULL,
          "components" jsonb NOT NULL,
          "by_products" jsonb NOT NULL,
          "note" text,
          "valid_from" text,
          "valid_until" text,
          "extensions" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_manufacturing_bom_uses" (
          "tenant_id" uuid NOT NULL,
          "bom_id" uuid NOT NULL,
          "variant_id" uuid NOT NULL
        )",
            "CREATE INDEX "effect_biz_manufacturing_boms_tenant_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_boms_variant_id_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "variant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_boms_product_id_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "product_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_boms_status_idx" ON "effect_biz_manufacturing_boms" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_manufacturing_boms_revision_key" ON "effect_biz_manufacturing_boms" ("tenant_id", "company_id", "variant_id", "revision")",
            "CREATE INDEX "effect_biz_manufacturing_boms_extensions_idx" ON "effect_biz_manufacturing_boms" USING gin ("extensions" jsonb_path_ops)",
            "CREATE INDEX "effect_biz_manufacturing_bom_uses_bom_idx" ON "effect_biz_manufacturing_bom_uses" ("tenant_id", "bom_id")",
            "CREATE INDEX "effect_biz_manufacturing_bom_uses_variant_idx" ON "effect_biz_manufacturing_bom_uses" ("tenant_id", "variant_id")",
          ],
        ]
      `);
    }),
  );
});
