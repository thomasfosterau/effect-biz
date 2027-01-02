import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Receivables from "../../src/receivables/Receivables.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of receivables on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Receivables.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_receivables" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "customer_id" text NOT NULL,
          "kind" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "instalment" integer NOT NULL,
          "document_number" text NOT NULL,
          "currency" text NOT NULL,
          "amount" text NOT NULL,
          "base_amount" text NOT NULL,
          "outstanding" text NOT NULL,
          "outstanding_base_amount" text NOT NULL,
          "owed_from" text NOT NULL,
          "due_on" text NOT NULL,
          "status" text NOT NULL,
          "cancelled" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_receivable_allocations" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "owed_id" text NOT NULL,
          "credit_id" text NOT NULL,
          "amount" text NOT NULL,
          "base_amount" text NOT NULL,
          "credit_base_amount" text NOT NULL,
          "counts_from" text NOT NULL,
          "status" text NOT NULL,
          "undone" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_receivable_entries" (
          "tenant_id" text NOT NULL,
          "receivable_id" text NOT NULL,
          "entry_key" text NOT NULL,
          "counts_from" text NOT NULL,
          "amount" bigint NOT NULL,
          "base_amount" bigint NOT NULL
        )",
            "CREATE INDEX "effect_biz_receivables_tenant_idx" ON "effect_biz_receivables" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_receivables_company_id_idx" ON "effect_biz_receivables" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_receivables_customer_id_idx" ON "effect_biz_receivables" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_receivables_due_on_idx" ON "effect_biz_receivables" ("tenant_id", "due_on", "id")",
            "CREATE INDEX "effect_biz_receivables_status_idx" ON "effect_biz_receivables" ("tenant_id", "status", "id")",
            "CREATE UNIQUE INDEX "effect_biz_receivables_document_key" ON "effect_biz_receivables" ("tenant_id", "entity_kind", "entity_id", "instalment")",
            "CREATE INDEX "effect_biz_receivable_allocations_tenant_idx" ON "effect_biz_receivable_allocations" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_receivable_allocations_owed_id_idx" ON "effect_biz_receivable_allocations" ("tenant_id", "owed_id", "id")",
            "CREATE INDEX "effect_biz_receivable_allocations_credit_id_idx" ON "effect_biz_receivable_allocations" ("tenant_id", "credit_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_receivable_entries_entry_key" ON "effect_biz_receivable_entries" ("tenant_id", "receivable_id", "entry_key")",
          ],
          [
            "CREATE TABLE "effect_biz_customer_payments" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "customer_id" text NOT NULL,
          "kind" text NOT NULL,
          "document_number" text NOT NULL,
          "moved_on" text NOT NULL,
          "currency" text NOT NULL,
          "amount" text NOT NULL,
          "base_amount" text NOT NULL,
          "rate" text NOT NULL,
          "method" text NOT NULL,
          "reference" text,
          "external_key" text,
          "status" text NOT NULL,
          "voided" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_customer_payments_tenant_idx" ON "effect_biz_customer_payments" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_customer_payments_company_id_idx" ON "effect_biz_customer_payments" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_customer_payments_customer_id_idx" ON "effect_biz_customer_payments" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_customer_payments_moved_on_idx" ON "effect_biz_customer_payments" ("tenant_id", "moved_on", "id")",
            "CREATE UNIQUE INDEX "effect_biz_customer_payments_number_key" ON "effect_biz_customer_payments" ("tenant_id", "company_id", "document_number")",
            "CREATE UNIQUE INDEX "effect_biz_customer_payments_external_key" ON "effect_biz_customer_payments" ("tenant_id", "company_id", "external_key") WHERE "external_key" IS NOT NULL",
          ],
          [
            "ALTER TABLE "effect_biz_receivables" ADD COLUMN "account_category" text",
            "ALTER TABLE "effect_biz_customer_payments" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of receivables on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Receivables.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_receivables" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "customer_id" uuid NOT NULL,
          "kind" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "instalment" integer NOT NULL,
          "document_number" text NOT NULL,
          "currency" text NOT NULL,
          "amount" jsonb NOT NULL,
          "base_amount" jsonb NOT NULL,
          "outstanding" jsonb NOT NULL,
          "outstanding_base_amount" jsonb NOT NULL,
          "owed_from" text NOT NULL,
          "due_on" text NOT NULL,
          "status" text NOT NULL,
          "cancelled" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_receivable_allocations" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "owed_id" uuid NOT NULL,
          "credit_id" uuid NOT NULL,
          "amount" jsonb NOT NULL,
          "base_amount" jsonb NOT NULL,
          "credit_base_amount" jsonb NOT NULL,
          "counts_from" text NOT NULL,
          "status" text NOT NULL,
          "undone" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_receivable_entries" (
          "tenant_id" uuid NOT NULL,
          "receivable_id" uuid NOT NULL,
          "entry_key" text NOT NULL,
          "counts_from" text NOT NULL,
          "amount" bigint NOT NULL,
          "base_amount" bigint NOT NULL
        )",
            "CREATE INDEX "effect_biz_receivables_tenant_idx" ON "effect_biz_receivables" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_receivables_company_id_idx" ON "effect_biz_receivables" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_receivables_customer_id_idx" ON "effect_biz_receivables" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_receivables_due_on_idx" ON "effect_biz_receivables" ("tenant_id", "due_on" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_receivables_status_idx" ON "effect_biz_receivables" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_receivables_document_key" ON "effect_biz_receivables" ("tenant_id", "entity_kind", "entity_id", "instalment")",
            "CREATE INDEX "effect_biz_receivable_allocations_tenant_idx" ON "effect_biz_receivable_allocations" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_receivable_allocations_owed_id_idx" ON "effect_biz_receivable_allocations" ("tenant_id", "owed_id", "id")",
            "CREATE INDEX "effect_biz_receivable_allocations_credit_id_idx" ON "effect_biz_receivable_allocations" ("tenant_id", "credit_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_receivable_entries_entry_key" ON "effect_biz_receivable_entries" ("tenant_id", "receivable_id", "entry_key")",
          ],
          [
            "CREATE TABLE "effect_biz_customer_payments" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "customer_id" uuid NOT NULL,
          "kind" text NOT NULL,
          "document_number" text NOT NULL,
          "moved_on" text NOT NULL,
          "currency" text NOT NULL,
          "amount" jsonb NOT NULL,
          "base_amount" jsonb NOT NULL,
          "rate" jsonb NOT NULL,
          "method" text NOT NULL,
          "reference" text,
          "external_key" text,
          "status" text NOT NULL,
          "voided" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_customer_payments_tenant_idx" ON "effect_biz_customer_payments" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_customer_payments_company_id_idx" ON "effect_biz_customer_payments" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_customer_payments_customer_id_idx" ON "effect_biz_customer_payments" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_customer_payments_moved_on_idx" ON "effect_biz_customer_payments" ("tenant_id", "moved_on" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_customer_payments_number_key" ON "effect_biz_customer_payments" ("tenant_id", "company_id", "document_number")",
            "CREATE UNIQUE INDEX "effect_biz_customer_payments_external_key" ON "effect_biz_customer_payments" ("tenant_id", "company_id", "external_key") WHERE "external_key" IS NOT NULL",
          ],
          [
            "ALTER TABLE "effect_biz_receivables" ADD COLUMN "account_category" text",
            "ALTER TABLE "effect_biz_customer_payments" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});
