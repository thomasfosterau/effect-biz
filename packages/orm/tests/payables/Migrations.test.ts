import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Payables from "../../src/payables/Payables.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of payables on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Payables.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_payables" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "payee_id" text NOT NULL,
          "kind" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "instalment" integer NOT NULL,
          "document_number" text NOT NULL,
          "reference" text NOT NULL,
          "currency" text NOT NULL,
          "amount" text NOT NULL,
          "base_amount" text NOT NULL,
          "outstanding" text NOT NULL,
          "owed_from" text NOT NULL,
          "due_on" text NOT NULL,
          "status" text NOT NULL,
          "hold" text,
          "cancelled" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_payable_entries" (
          "tenant_id" text NOT NULL,
          "payable_id" text NOT NULL,
          "entry_key" text NOT NULL,
          "counts_from" text NOT NULL,
          "amount" bigint NOT NULL
        )",
            "CREATE INDEX "effect_biz_payables_tenant_idx" ON "effect_biz_payables" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payables_company_id_idx" ON "effect_biz_payables" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_payables_payee_id_idx" ON "effect_biz_payables" ("tenant_id", "payee_id", "id")",
            "CREATE INDEX "effect_biz_payables_due_on_idx" ON "effect_biz_payables" ("tenant_id", "due_on", "id")",
            "CREATE INDEX "effect_biz_payables_status_idx" ON "effect_biz_payables" ("tenant_id", "status", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payables_document_key" ON "effect_biz_payables" ("tenant_id", "entity_kind", "entity_id", "instalment")",
            "CREATE UNIQUE INDEX "effect_biz_payable_entries_entry_key" ON "effect_biz_payable_entries" ("tenant_id", "payable_id", "entry_key")",
          ],
          [
            "CREATE TABLE "effect_biz_payee_accounts" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "payee_id" text NOT NULL,
          "currency" text NOT NULL,
          "scheme" text NOT NULL,
          "number_ending" text NOT NULL,
          "status" text NOT NULL,
          "verified" text,
          "retired" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_payee_account_details" (
          "tenant_id" text NOT NULL,
          "payee_account_id" text NOT NULL,
          "details" text NOT NULL
        )",
            "CREATE INDEX "effect_biz_payee_accounts_tenant_idx" ON "effect_biz_payee_accounts" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payee_accounts_company_id_idx" ON "effect_biz_payee_accounts" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_payee_accounts_payee_id_idx" ON "effect_biz_payee_accounts" ("tenant_id", "payee_id", "id")",
            "CREATE INDEX "effect_biz_payee_accounts_status_idx" ON "effect_biz_payee_accounts" ("tenant_id", "status", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payee_account_details_account_key" ON "effect_biz_payee_account_details" ("tenant_id", "payee_account_id")",
          ],
          [
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "paying" text",
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "settlements" text",
            "CREATE TABLE "effect_biz_payment_batches" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "document_number" text NOT NULL,
          "currency" text NOT NULL,
          "pay_on" text NOT NULL,
          "payments" text NOT NULL,
          "total" text NOT NULL,
          "rate" text,
          "status" text NOT NULL,
          "submission" text,
          "approved" text,
          "rejected" text,
          "exported" text,
          "completed" text,
          "cancelled" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_payment_batches_tenant_idx" ON "effect_biz_payment_batches" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payment_batches_company_id_idx" ON "effect_biz_payment_batches" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_payment_batches_pay_on_idx" ON "effect_biz_payment_batches" ("tenant_id", "pay_on", "id")",
            "CREATE INDEX "effect_biz_payment_batches_status_idx" ON "effect_biz_payment_batches" ("tenant_id", "status", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payment_batches_number_key" ON "effect_biz_payment_batches" ("tenant_id", "company_id", "document_number")",
          ],
          [
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "disputed" text",
          ],
          [
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of payables on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Payables.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_payables" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "payee_id" uuid NOT NULL,
          "kind" text NOT NULL,
          "entity_kind" text NOT NULL,
          "entity_id" text NOT NULL,
          "instalment" integer NOT NULL,
          "document_number" text NOT NULL,
          "reference" text NOT NULL,
          "currency" text NOT NULL,
          "amount" jsonb NOT NULL,
          "base_amount" jsonb NOT NULL,
          "outstanding" jsonb NOT NULL,
          "owed_from" text NOT NULL,
          "due_on" text NOT NULL,
          "status" text NOT NULL,
          "hold" jsonb,
          "cancelled" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_payable_entries" (
          "tenant_id" uuid NOT NULL,
          "payable_id" uuid NOT NULL,
          "entry_key" text NOT NULL,
          "counts_from" text NOT NULL,
          "amount" bigint NOT NULL
        )",
            "CREATE INDEX "effect_biz_payables_tenant_idx" ON "effect_biz_payables" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payables_company_id_idx" ON "effect_biz_payables" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_payables_payee_id_idx" ON "effect_biz_payables" ("tenant_id", "payee_id", "id")",
            "CREATE INDEX "effect_biz_payables_due_on_idx" ON "effect_biz_payables" ("tenant_id", "due_on" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_payables_status_idx" ON "effect_biz_payables" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payables_document_key" ON "effect_biz_payables" ("tenant_id", "entity_kind", "entity_id", "instalment")",
            "CREATE UNIQUE INDEX "effect_biz_payable_entries_entry_key" ON "effect_biz_payable_entries" ("tenant_id", "payable_id", "entry_key")",
          ],
          [
            "CREATE TABLE "effect_biz_payee_accounts" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "payee_id" uuid NOT NULL,
          "currency" text NOT NULL,
          "scheme" text NOT NULL,
          "number_ending" text NOT NULL,
          "status" text NOT NULL,
          "verified" jsonb,
          "retired" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_payee_account_details" (
          "tenant_id" uuid NOT NULL,
          "payee_account_id" uuid NOT NULL,
          "details" jsonb NOT NULL
        )",
            "CREATE INDEX "effect_biz_payee_accounts_tenant_idx" ON "effect_biz_payee_accounts" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payee_accounts_company_id_idx" ON "effect_biz_payee_accounts" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_payee_accounts_payee_id_idx" ON "effect_biz_payee_accounts" ("tenant_id", "payee_id", "id")",
            "CREATE INDEX "effect_biz_payee_accounts_status_idx" ON "effect_biz_payee_accounts" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payee_account_details_account_key" ON "effect_biz_payee_account_details" ("tenant_id", "payee_account_id")",
          ],
          [
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "paying" jsonb",
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "settlements" jsonb",
            "CREATE TABLE "effect_biz_payment_batches" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "document_number" text NOT NULL,
          "currency" text NOT NULL,
          "pay_on" text NOT NULL,
          "payments" jsonb NOT NULL,
          "total" jsonb NOT NULL,
          "rate" jsonb,
          "status" text NOT NULL,
          "submission" jsonb,
          "approved" jsonb,
          "rejected" jsonb,
          "exported" jsonb,
          "completed" jsonb,
          "cancelled" jsonb,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_payment_batches_tenant_idx" ON "effect_biz_payment_batches" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_payment_batches_company_id_idx" ON "effect_biz_payment_batches" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_payment_batches_pay_on_idx" ON "effect_biz_payment_batches" ("tenant_id", "pay_on" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_payment_batches_status_idx" ON "effect_biz_payment_batches" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_payment_batches_number_key" ON "effect_biz_payment_batches" ("tenant_id", "company_id", "document_number")",
          ],
          [
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "disputed" jsonb",
          ],
          [
            "ALTER TABLE "effect_biz_payables" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});
