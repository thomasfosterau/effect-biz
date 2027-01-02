import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Bills from "../../src/bills/Bills.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of bills on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Bills.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_bills" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "kind" text NOT NULL,
          "document_number" text NOT NULL,
          "supplier_id" text NOT NULL,
          "supplier" text NOT NULL,
          "supplier_number" text NOT NULL,
          "currency" text NOT NULL,
          "is_tax_inclusive" integer NOT NULL,
          "bill_date" text NOT NULL,
          "payment_terms" text,
          "due_on" text NOT NULL,
          "schedule" text NOT NULL,
          "lines" text NOT NULL,
          "tax" text NOT NULL,
          "total" text NOT NULL,
          "base_amounts" text NOT NULL,
          "note" text,
          "status" text NOT NULL,
          "submission" text,
          "approved" text,
          "rejected" text,
          "voided" text,
          "extensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_bills_tenant_idx" ON "effect_biz_bills" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_bills_supplier_id_idx" ON "effect_biz_bills" ("tenant_id", "supplier_id", "id")",
            "CREATE INDEX "effect_biz_bills_bill_date_idx" ON "effect_biz_bills" ("tenant_id", "bill_date", "id")",
            "CREATE INDEX "effect_biz_bills_due_on_idx" ON "effect_biz_bills" ("tenant_id", "due_on", "id")",
            "CREATE INDEX "effect_biz_bills_status_idx" ON "effect_biz_bills" ("tenant_id", "status", "id")",
            "CREATE UNIQUE INDEX "effect_biz_bills_number_key" ON "effect_biz_bills" ("tenant_id", "company_id", "document_number")",
            "CREATE UNIQUE INDEX "effect_biz_bills_supplier_number_key" ON "effect_biz_bills" ("tenant_id", "company_id", "supplier_id", "kind", (lower(replace("supplier_number", ' ', '')))) WHERE "voided" IS NULL",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "mismatches" text",
            "CREATE TABLE "effect_biz_bill_settings" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "tolerances" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_billed_orders" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "lines" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE UNIQUE INDEX "effect_biz_bill_settings_company_key" ON "effect_biz_bill_settings" ("tenant_id", "company_id")",
          ],
          [
            "CREATE TABLE "effect_biz_order_clearings" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "lines" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "disputed" text",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "account_category" text",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "return_id" text",
            "CREATE INDEX "effect_biz_bills_return_id_idx" ON "effect_biz_bills" ("tenant_id", "return_id", "id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of bills on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Bills.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_bills" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "kind" text NOT NULL,
          "document_number" text NOT NULL,
          "supplier_id" uuid NOT NULL,
          "supplier" jsonb NOT NULL,
          "supplier_number" text NOT NULL,
          "currency" text NOT NULL,
          "is_tax_inclusive" boolean NOT NULL,
          "bill_date" text NOT NULL,
          "payment_terms" text,
          "due_on" text NOT NULL,
          "schedule" jsonb NOT NULL,
          "lines" jsonb NOT NULL,
          "tax" jsonb NOT NULL,
          "total" jsonb NOT NULL,
          "base_amounts" jsonb NOT NULL,
          "note" text,
          "status" text NOT NULL,
          "submission" jsonb,
          "approved" jsonb,
          "rejected" jsonb,
          "voided" jsonb,
          "extensions" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_bills_tenant_idx" ON "effect_biz_bills" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_bills_supplier_id_idx" ON "effect_biz_bills" ("tenant_id", "supplier_id", "id")",
            "CREATE INDEX "effect_biz_bills_bill_date_idx" ON "effect_biz_bills" ("tenant_id", "bill_date" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_bills_due_on_idx" ON "effect_biz_bills" ("tenant_id", "due_on" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_bills_status_idx" ON "effect_biz_bills" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_bills_number_key" ON "effect_biz_bills" ("tenant_id", "company_id", "document_number")",
            "CREATE UNIQUE INDEX "effect_biz_bills_supplier_number_key" ON "effect_biz_bills" ("tenant_id", "company_id", "supplier_id", "kind", (lower(replace("supplier_number", ' ', '')))) WHERE "voided" IS NULL",
            "CREATE INDEX "effect_biz_bills_extensions_idx" ON "effect_biz_bills" USING gin ("extensions" jsonb_path_ops)",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "mismatches" jsonb",
            "CREATE TABLE "effect_biz_bill_settings" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "tolerances" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_billed_orders" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "lines" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE UNIQUE INDEX "effect_biz_bill_settings_company_key" ON "effect_biz_bill_settings" ("tenant_id", "company_id")",
          ],
          [
            "CREATE TABLE "effect_biz_order_clearings" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "lines" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "disputed" jsonb",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "account_category" text",
          ],
          [
            "ALTER TABLE "effect_biz_bills" ADD COLUMN "return_id" uuid",
            "CREATE INDEX "effect_biz_bills_return_id_idx" ON "effect_biz_bills" ("tenant_id", "return_id", "id")",
          ],
        ]
      `);
    }),
  );
});
