import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the ledger's migrations on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Ledger.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_ledger_accounts" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "kind" text NOT NULL,
          "parent_id" text,
          "is_group" integer NOT NULL,
          "is_control" integer NOT NULL,
          "description" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_ledger_journals" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "document_number" text,
          "status" text NOT NULL,
          "accounting_date" text NOT NULL,
          "description" text NOT NULL,
          "currency" text NOT NULL,
          "lines" text NOT NULL,
          "source" text,
          "record_key" text,
          "reverses_id" text,
          "posted_at" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_ledger_postings" (
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "journal_id" text NOT NULL,
          "account_id" text NOT NULL,
          "accounting_date" text NOT NULL,
          "currency" text NOT NULL,
          "debit" bigint NOT NULL,
          "credit" bigint NOT NULL,
          CONSTRAINT "effect_biz_ledger_postings_pkey" PRIMARY KEY ("tenant_id", "journal_id", "account_id")
        )",
            "CREATE INDEX "effect_biz_ledger_accounts_tenant_idx" ON "effect_biz_ledger_accounts" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_accounts_code_key" ON "effect_biz_ledger_accounts" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_ledger_journals_tenant_idx" ON "effect_biz_ledger_journals" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ledger_journals_status_idx" ON "effect_biz_ledger_journals" ("tenant_id", "status", "id")",
            "CREATE INDEX "effect_biz_ledger_journals_accounting_date_idx" ON "effect_biz_ledger_journals" ("tenant_id", "accounting_date", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_journals_document_number_key" ON "effect_biz_ledger_journals" ("tenant_id", "company_id", "document_number")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_journals_record_key_key" ON "effect_biz_ledger_journals" ("tenant_id", "company_id", "record_key")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_journals_reverses_id_key" ON "effect_biz_ledger_journals" ("tenant_id", "reverses_id")",
            "CREATE INDEX "effect_biz_ledger_postings_account_idx" ON "effect_biz_ledger_postings" ("tenant_id", "company_id", "account_id", "accounting_date")",
          ],
          [
            "CREATE TABLE "effect_biz_ledger_books" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "closed_to" text,
          "locked_to" text,
          "late_postings" text NOT NULL,
          "retained_earnings_id" text,
          "closed_years" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
          ],
          [
            "CREATE TABLE "effect_biz_ledger_dimension_postings" (
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "journal_id" text NOT NULL,
          "part" integer NOT NULL,
          "dimension" text NOT NULL,
          "value_id" text NOT NULL,
          "account_id" text NOT NULL,
          "accounting_date" text NOT NULL,
          "currency" text NOT NULL,
          "debit" bigint NOT NULL,
          "credit" bigint NOT NULL,
          CONSTRAINT "effect_biz_ledger_dimension_postings_pkey" PRIMARY KEY ("tenant_id", "journal_id", "part", "dimension")
        )",
            "CREATE INDEX "effect_biz_ledger_dimension_postings_value_idx" ON "effect_biz_ledger_dimension_postings" ("tenant_id", "company_id", "dimension", "value_id", "accounting_date")",
          ],
          [
            "ALTER TABLE "effect_biz_ledger_accounts" ADD COLUMN "cash_flow" text",
          ],
        ]
      `);
    }),
  );

  it.effect("do not change for the account mapping", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(AccountMappings.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_ledger_account_mappings" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "rules" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the ledger's migrations on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Ledger.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_ledger_accounts" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "kind" text NOT NULL,
          "parent_id" uuid,
          "is_group" boolean NOT NULL,
          "is_control" boolean NOT NULL,
          "description" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_ledger_journals" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "document_number" text,
          "status" text NOT NULL,
          "accounting_date" text NOT NULL,
          "description" text NOT NULL,
          "currency" text NOT NULL,
          "lines" jsonb NOT NULL,
          "source" jsonb,
          "record_key" text,
          "reverses_id" uuid,
          "posted_at" timestamptz,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_ledger_postings" (
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "journal_id" uuid NOT NULL,
          "account_id" uuid NOT NULL,
          "accounting_date" text NOT NULL,
          "currency" text NOT NULL,
          "debit" bigint NOT NULL,
          "credit" bigint NOT NULL,
          CONSTRAINT "effect_biz_ledger_postings_pkey" PRIMARY KEY ("tenant_id", "journal_id", "account_id")
        )",
            "CREATE INDEX "effect_biz_ledger_accounts_tenant_idx" ON "effect_biz_ledger_accounts" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_accounts_code_key" ON "effect_biz_ledger_accounts" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_ledger_journals_tenant_idx" ON "effect_biz_ledger_journals" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ledger_journals_status_idx" ON "effect_biz_ledger_journals" ("tenant_id", "status" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_ledger_journals_accounting_date_idx" ON "effect_biz_ledger_journals" ("tenant_id", "accounting_date" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_journals_document_number_key" ON "effect_biz_ledger_journals" ("tenant_id", "company_id", "document_number")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_journals_record_key_key" ON "effect_biz_ledger_journals" ("tenant_id", "company_id", "record_key")",
            "CREATE UNIQUE INDEX "effect_biz_ledger_journals_reverses_id_key" ON "effect_biz_ledger_journals" ("tenant_id", "reverses_id")",
            "CREATE INDEX "effect_biz_ledger_postings_account_idx" ON "effect_biz_ledger_postings" ("tenant_id", "company_id", "account_id", "accounting_date")",
          ],
          [
            "CREATE TABLE "effect_biz_ledger_books" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "closed_to" text,
          "locked_to" text,
          "late_postings" text NOT NULL,
          "retained_earnings_id" uuid,
          "closed_years" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
          ],
          [
            "CREATE TABLE "effect_biz_ledger_dimension_postings" (
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "journal_id" uuid NOT NULL,
          "part" integer NOT NULL,
          "dimension" text NOT NULL,
          "value_id" uuid NOT NULL,
          "account_id" uuid NOT NULL,
          "accounting_date" text NOT NULL,
          "currency" text NOT NULL,
          "debit" bigint NOT NULL,
          "credit" bigint NOT NULL,
          CONSTRAINT "effect_biz_ledger_dimension_postings_pkey" PRIMARY KEY ("tenant_id", "journal_id", "part", "dimension")
        )",
            "CREATE INDEX "effect_biz_ledger_dimension_postings_value_idx" ON "effect_biz_ledger_dimension_postings" ("tenant_id", "company_id", "dimension", "value_id", "accounting_date")",
          ],
          [
            "ALTER TABLE "effect_biz_ledger_accounts" ADD COLUMN "cash_flow" text",
          ],
        ]
      `);
    }),
  );

  it.effect("do not change for the account mapping", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(AccountMappings.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_ledger_account_mappings" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "rules" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
          ],
        ]
      `);
    }),
  );
});
