import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Invoicing from "../../src/invoicing/Invoicing.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of invoicing on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Invoicing.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_invoicing_invoices" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "document_number" text,
          "status" text NOT NULL,
          "customer_id" text NOT NULL,
          "bill_to" text NOT NULL,
          "issuer" text,
          "customer_reference" text,
          "note" text,
          "currency" text NOT NULL,
          "is_tax_inclusive" integer NOT NULL,
          "document_date" text NOT NULL,
          "payment_terms" text,
          "due_on" text NOT NULL,
          "schedule" text NOT NULL,
          "lines" text NOT NULL,
          "tax" text,
          "total" text NOT NULL,
          "base_amounts" text,
          "issued" text,
          "voided" text,
          "extensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_invoicing_invoices_tenant_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_status_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "status", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_customer_id_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_document_date_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "document_date", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_due_on_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "due_on", "id")",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_invoices_number_key" ON "effect_biz_invoicing_invoices" ("tenant_id", "company_id", "document_number") WHERE "document_number" IS NOT NULL",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "credited" text",
            "CREATE TABLE "effect_biz_invoicing_credit_notes" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "document_number" text,
          "status" text NOT NULL,
          "invoice_id" text NOT NULL,
          "invoice_number" text NOT NULL,
          "customer_id" text NOT NULL,
          "bill_to" text NOT NULL,
          "issuer" text,
          "reason" text,
          "note" text,
          "currency" text NOT NULL,
          "is_tax_inclusive" integer NOT NULL,
          "document_date" text NOT NULL,
          "lines" text NOT NULL,
          "tax" text NOT NULL,
          "total" text NOT NULL,
          "base_amounts" text NOT NULL,
          "issued" text,
          "voided" text,
          "extensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_tenant_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_status_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "status", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_invoice_id_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "invoice_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_customer_id_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_document_date_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "document_date", "id")",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_credit_notes_number_key" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "company_id", "document_number") WHERE "document_number" IS NOT NULL",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "request_key" text",
            "ALTER TABLE "effect_biz_invoicing_credit_notes" ADD COLUMN "request_key" text",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_invoices_request_key" ON "effect_biz_invoicing_invoices" ("tenant_id", "request_key") WHERE "request_key" IS NOT NULL",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_credit_notes_request_key" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "request_key") WHERE "request_key" IS NOT NULL",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "paid_on" text",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "account_category" text",
            "ALTER TABLE "effect_biz_invoicing_credit_notes" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of invoicing on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Invoicing.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_invoicing_invoices" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "document_number" text,
          "status" text NOT NULL,
          "customer_id" uuid NOT NULL,
          "bill_to" jsonb NOT NULL,
          "issuer" jsonb,
          "customer_reference" text,
          "note" text,
          "currency" text NOT NULL,
          "is_tax_inclusive" boolean NOT NULL,
          "document_date" text NOT NULL,
          "payment_terms" text,
          "due_on" text NOT NULL,
          "schedule" jsonb NOT NULL,
          "lines" jsonb NOT NULL,
          "tax" jsonb,
          "total" jsonb NOT NULL,
          "base_amounts" jsonb,
          "issued" jsonb,
          "voided" jsonb,
          "extensions" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_invoicing_invoices_tenant_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_status_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_customer_id_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_document_date_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "document_date" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_invoicing_invoices_due_on_idx" ON "effect_biz_invoicing_invoices" ("tenant_id", "due_on" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_invoices_number_key" ON "effect_biz_invoicing_invoices" ("tenant_id", "company_id", "document_number") WHERE "document_number" IS NOT NULL",
            "CREATE INDEX "effect_biz_invoicing_invoices_extensions_idx" ON "effect_biz_invoicing_invoices" USING gin ("extensions" jsonb_path_ops)",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "credited" jsonb",
            "CREATE TABLE "effect_biz_invoicing_credit_notes" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "document_number" text,
          "status" text NOT NULL,
          "invoice_id" uuid NOT NULL,
          "invoice_number" text NOT NULL,
          "customer_id" uuid NOT NULL,
          "bill_to" jsonb NOT NULL,
          "issuer" jsonb,
          "reason" text,
          "note" text,
          "currency" text NOT NULL,
          "is_tax_inclusive" boolean NOT NULL,
          "document_date" text NOT NULL,
          "lines" jsonb NOT NULL,
          "tax" jsonb NOT NULL,
          "total" jsonb NOT NULL,
          "base_amounts" jsonb NOT NULL,
          "issued" jsonb,
          "voided" jsonb,
          "extensions" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_tenant_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_status_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_invoice_id_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "invoice_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_customer_id_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "customer_id", "id")",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_document_date_idx" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "document_date" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_credit_notes_number_key" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "company_id", "document_number") WHERE "document_number" IS NOT NULL",
            "CREATE INDEX "effect_biz_invoicing_credit_notes_extensions_idx" ON "effect_biz_invoicing_credit_notes" USING gin ("extensions" jsonb_path_ops)",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "request_key" text",
            "ALTER TABLE "effect_biz_invoicing_credit_notes" ADD COLUMN "request_key" text",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_invoices_request_key" ON "effect_biz_invoicing_invoices" ("tenant_id", "request_key") WHERE "request_key" IS NOT NULL",
            "CREATE UNIQUE INDEX "effect_biz_invoicing_credit_notes_request_key" ON "effect_biz_invoicing_credit_notes" ("tenant_id", "request_key") WHERE "request_key" IS NOT NULL",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "paid_on" text",
          ],
          [
            "ALTER TABLE "effect_biz_invoicing_invoices" ADD COLUMN "account_category" text",
            "ALTER TABLE "effect_biz_invoicing_credit_notes" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});
