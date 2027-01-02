import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Planning from "../../src/manufacturing/Planning.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of planning runs on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Planning.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_manufacturing_planning_runs" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "warehouse_id" text NOT NULL,
          "on" text NOT NULL,
          "counts" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_manufacturing_plan_lines" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "run_id" text NOT NULL,
          "company_id" text NOT NULL,
          "kind" text NOT NULL,
          "variant_id" text NOT NULL,
          "product_id" text NOT NULL,
          "quantity" text NOT NULL,
          "act_by" text NOT NULL,
          "due_on" text,
          "needed_on" text,
          "is_late" integer NOT NULL,
          "bill_of_materials_id" text,
          "supply" text,
          "reason" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_manufacturing_planning_runs_tenant_idx" ON "effect_biz_manufacturing_planning_runs" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_planning_runs_warehouse_id_idx" ON "effect_biz_manufacturing_planning_runs" ("tenant_id", "warehouse_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_planning_runs_on_idx" ON "effect_biz_manufacturing_planning_runs" ("tenant_id", "on", "id")",
            "CREATE INDEX "effect_biz_manufacturing_plan_lines_tenant_idx" ON "effect_biz_manufacturing_plan_lines" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_plan_lines_run_id_idx" ON "effect_biz_manufacturing_plan_lines" ("tenant_id", "run_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_plan_lines_act_by_idx" ON "effect_biz_manufacturing_plan_lines" ("tenant_id", "run_id", "act_by", "id")",
          ],
          [
            "CREATE TABLE "effect_biz_manufacturing_forecasts" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "warehouse_id" text NOT NULL,
          "variant_id" text NOT NULL,
          "product_id" text NOT NULL,
          "from" text NOT NULL,
          "until" text NOT NULL,
          "quantity" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_manufacturing_lot_sizes" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "warehouse_id" text NOT NULL,
          "variant_id" text NOT NULL,
          "unit" text NOT NULL,
          "policy" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_tenant_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_variant_id_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "variant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_from_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "from", "id")",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_until_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "until", "id")",
            "CREATE INDEX "effect_biz_manufacturing_lot_sizes_tenant_idx" ON "effect_biz_manufacturing_lot_sizes" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_lot_sizes_variant_id_idx" ON "effect_biz_manufacturing_lot_sizes" ("tenant_id", "variant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_manufacturing_lot_sizes_variant_key" ON "effect_biz_manufacturing_lot_sizes" ("tenant_id", "warehouse_id", "variant_id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of planning runs on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Planning.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_manufacturing_planning_runs" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "warehouse_id" uuid NOT NULL,
          "on" text NOT NULL,
          "counts" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_manufacturing_plan_lines" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "run_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "kind" text NOT NULL,
          "variant_id" uuid NOT NULL,
          "product_id" uuid NOT NULL,
          "quantity" jsonb NOT NULL,
          "act_by" text NOT NULL,
          "due_on" text,
          "needed_on" text,
          "is_late" boolean NOT NULL,
          "bill_of_materials_id" uuid,
          "supply" jsonb,
          "reason" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_manufacturing_planning_runs_tenant_idx" ON "effect_biz_manufacturing_planning_runs" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_planning_runs_warehouse_id_idx" ON "effect_biz_manufacturing_planning_runs" ("tenant_id", "warehouse_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_planning_runs_on_idx" ON "effect_biz_manufacturing_planning_runs" ("tenant_id", "on" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_manufacturing_plan_lines_tenant_idx" ON "effect_biz_manufacturing_plan_lines" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_plan_lines_run_id_idx" ON "effect_biz_manufacturing_plan_lines" ("tenant_id", "run_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_plan_lines_act_by_idx" ON "effect_biz_manufacturing_plan_lines" ("tenant_id", "run_id", "act_by", "id")",
          ],
          [
            "CREATE TABLE "effect_biz_manufacturing_forecasts" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "warehouse_id" uuid NOT NULL,
          "variant_id" uuid NOT NULL,
          "product_id" uuid NOT NULL,
          "from" text NOT NULL,
          "until" text NOT NULL,
          "quantity" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_manufacturing_lot_sizes" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "warehouse_id" uuid NOT NULL,
          "variant_id" uuid NOT NULL,
          "unit" text NOT NULL,
          "policy" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_tenant_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_variant_id_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "variant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_from_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "from" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_manufacturing_forecasts_until_idx" ON "effect_biz_manufacturing_forecasts" ("tenant_id", "until" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_manufacturing_lot_sizes_tenant_idx" ON "effect_biz_manufacturing_lot_sizes" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_manufacturing_lot_sizes_variant_id_idx" ON "effect_biz_manufacturing_lot_sizes" ("tenant_id", "variant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_manufacturing_lot_sizes_variant_key" ON "effect_biz_manufacturing_lot_sizes" ("tenant_id", "warehouse_id", "variant_id")",
          ],
        ]
      `);
    }),
  );
});
