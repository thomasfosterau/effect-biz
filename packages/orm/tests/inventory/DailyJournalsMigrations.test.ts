import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as DailyJournals from "../../src/inventory/DailyJournals.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of daily journals on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(DailyJournals.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_inventory_daily_journals" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "changes" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_inventory_stock_days" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "date" text NOT NULL,
          "collected" text NOT NULL,
          "taken" text NOT NULL,
          "number" integer NOT NULL,
          "is_waiting" integer NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE UNIQUE INDEX "effect_biz_inventory_daily_journals_company_key" ON "effect_biz_inventory_daily_journals" ("tenant_id", "company_id")",
            "CREATE UNIQUE INDEX "effect_biz_inventory_stock_days_date_key" ON "effect_biz_inventory_stock_days" ("tenant_id", "company_id", "date")",
            "CREATE INDEX "effect_biz_inventory_stock_days_waiting_idx" ON "effect_biz_inventory_stock_days" ("tenant_id", "company_id", "is_waiting")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of daily journals on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(DailyJournals.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_inventory_daily_journals" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "changes" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_inventory_stock_days" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "date" text NOT NULL,
          "collected" jsonb NOT NULL,
          "taken" jsonb NOT NULL,
          "number" integer NOT NULL,
          "is_waiting" boolean NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE UNIQUE INDEX "effect_biz_inventory_daily_journals_company_key" ON "effect_biz_inventory_daily_journals" ("tenant_id", "company_id")",
            "CREATE UNIQUE INDEX "effect_biz_inventory_stock_days_date_key" ON "effect_biz_inventory_stock_days" ("tenant_id", "company_id", "date")",
            "CREATE INDEX "effect_biz_inventory_stock_days_waiting_idx" ON "effect_biz_inventory_stock_days" ("tenant_id", "company_id", "is_waiting")",
          ],
        ]
      `);
    }),
  );
});
