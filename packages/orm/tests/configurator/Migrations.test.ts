import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Configurator from "../../src/configurator/Configurator.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of the configurator on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Configurator.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_configurable_products" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "product_id" text NOT NULL,
          "groups" text NOT NULL,
          "rules" text NOT NULL,
          "effects" text NOT NULL,
          "operations" text NOT NULL,
          "sku_prefix" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_configurations" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "configurable_product_id" text NOT NULL,
          "product_id" text NOT NULL,
          "variant_id" text NOT NULL,
          "choices" text NOT NULL,
          "hash" text NOT NULL,
          "description" text NOT NULL,
          "bill_of_materials_id" text,
          "routing_id" text,
          "recipe_hash" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_configurable_products_tenant_idx" ON "effect_biz_configurable_products" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_configurable_products_product_key" ON "effect_biz_configurable_products" ("tenant_id", "company_id", "product_id")",
            "CREATE INDEX "effect_biz_configurations_tenant_idx" ON "effect_biz_configurations" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_configurations_hash_key" ON "effect_biz_configurations" ("tenant_id", "configurable_product_id", "hash")",
            "CREATE UNIQUE INDEX "effect_biz_configurations_variant_key" ON "effect_biz_configurations" ("tenant_id", "variant_id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of the configurator on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Configurator.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_configurable_products" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "product_id" uuid NOT NULL,
          "groups" jsonb NOT NULL,
          "rules" jsonb NOT NULL,
          "effects" jsonb NOT NULL,
          "operations" jsonb NOT NULL,
          "sku_prefix" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_configurations" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "configurable_product_id" uuid NOT NULL,
          "product_id" uuid NOT NULL,
          "variant_id" uuid NOT NULL,
          "choices" jsonb NOT NULL,
          "hash" text NOT NULL,
          "description" text NOT NULL,
          "bill_of_materials_id" uuid,
          "routing_id" uuid,
          "recipe_hash" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_configurable_products_tenant_idx" ON "effect_biz_configurable_products" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_configurable_products_product_key" ON "effect_biz_configurable_products" ("tenant_id", "company_id", "product_id")",
            "CREATE INDEX "effect_biz_configurations_tenant_idx" ON "effect_biz_configurations" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_configurations_hash_key" ON "effect_biz_configurations" ("tenant_id", "configurable_product_id", "hash")",
            "CREATE UNIQUE INDEX "effect_biz_configurations_variant_key" ON "effect_biz_configurations" ("tenant_id", "variant_id")",
          ],
        ]
      `);
    }),
  );
});
