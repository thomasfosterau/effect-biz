import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import * as Payroll from "../../src/payroll/Payroll.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of payroll on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Payroll.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_payroll_pay_calendars" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "frequency" text NOT NULL,
          "starts_on" text NOT NULL,
          "payment_offset" integer NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_payroll_pay_items" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "kind" text NOT NULL,
          "category" text,
          "calculation" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_payroll_pay_setups" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "recurring" text NOT NULL,
          "split" text,
          "fund_member" text,
          "declaration" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_payroll_pay_calendars_tenant_idx" ON "effect_biz_payroll_pay_calendars" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payroll_pay_calendars_name_idx" ON "effect_biz_payroll_pay_calendars" ("tenant_id", "name", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payroll_pay_calendars_code_key" ON "effect_biz_payroll_pay_calendars" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_payroll_pay_items_tenant_idx" ON "effect_biz_payroll_pay_items" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payroll_pay_items_name_idx" ON "effect_biz_payroll_pay_items" ("tenant_id", "name", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payroll_pay_items_code_key" ON "effect_biz_payroll_pay_items" ("tenant_id", "company_id", (lower("code")))",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of payroll on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Payroll.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_payroll_pay_calendars" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "frequency" text NOT NULL,
          "starts_on" text NOT NULL,
          "payment_offset" integer NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_payroll_pay_items" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "kind" text NOT NULL,
          "category" text,
          "calculation" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_payroll_pay_setups" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "recurring" jsonb NOT NULL,
          "split" jsonb,
          "fund_member" text,
          "declaration" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_payroll_pay_calendars_tenant_idx" ON "effect_biz_payroll_pay_calendars" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payroll_pay_calendars_name_idx" ON "effect_biz_payroll_pay_calendars" ("tenant_id", "name" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payroll_pay_calendars_code_key" ON "effect_biz_payroll_pay_calendars" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_payroll_pay_items_tenant_idx" ON "effect_biz_payroll_pay_items" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payroll_pay_items_name_idx" ON "effect_biz_payroll_pay_items" ("tenant_id", "name" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payroll_pay_items_code_key" ON "effect_biz_payroll_pay_items" ("tenant_id", "company_id", (lower("code")))",
          ],
        ]
      `);
    }),
  );
});
