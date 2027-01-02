import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of parties on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(PartyDirectory.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_parties" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "display_name" text NOT NULL,
          "details" text NOT NULL,
          "roles" text NOT NULL,
          "identifiers" text NOT NULL,
          "addresses" text NOT NULL,
          "contact_mechanisms" text NOT NULL,
          "relationships" text NOT NULL,
          "accounts" text NOT NULL,
          "tags" text NOT NULL,
          "extensions" text NOT NULL,
          "merged_into" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_party_lookups" (
          "tenant_id" text NOT NULL,
          "party_id" text NOT NULL,
          "kind" text NOT NULL,
          "qualifier" text NOT NULL,
          "value" text NOT NULL
        )",
            "CREATE TABLE "effect_biz_customer_profiles" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "party_id" text NOT NULL,
          "currency" text,
          "payment_terms" text,
          "tax_treatment" text,
          "credit_limit" text,
          "on_credit_hold" integer NOT NULL,
          "billing_address_id" text,
          "shipping_address_id" text,
          "sales_rep_id" text,
          "customer_group" text,
          "should_ship_complete" integer,
          "invoicing" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_supplier_profiles" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "party_id" text NOT NULL,
          "currency" text,
          "payment_terms" text,
          "tax_treatment" text,
          "lead_time_days" integer,
          "minimum_order" text,
          "remittance_address_id" text,
          "category" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_parties_tenant_idx" ON "effect_biz_parties" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_parties_display_name_idx" ON "effect_biz_parties" ("tenant_id", "display_name", "id")",
            "CREATE INDEX "effect_biz_party_lookups_party_idx" ON "effect_biz_party_lookups" ("tenant_id", "party_id")",
            "CREATE INDEX "effect_biz_party_lookups_value_idx" ON "effect_biz_party_lookups" ("tenant_id", "kind", "value", "qualifier")",
            "CREATE UNIQUE INDEX "effect_biz_party_lookups_key" ON "effect_biz_party_lookups" ("tenant_id", "kind", "qualifier", "value") WHERE "kind" IN ('account', 'identifier')",
            "CREATE INDEX "effect_biz_customer_profiles_tenant_idx" ON "effect_biz_customer_profiles" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_customer_profiles_company_id_idx" ON "effect_biz_customer_profiles" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_customer_profiles_party_id_idx" ON "effect_biz_customer_profiles" ("tenant_id", "party_id", "id")",
            "CREATE INDEX "effect_biz_supplier_profiles_tenant_idx" ON "effect_biz_supplier_profiles" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_supplier_profiles_company_id_idx" ON "effect_biz_supplier_profiles" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_supplier_profiles_party_id_idx" ON "effect_biz_supplier_profiles" ("tenant_id", "party_id", "id")",
          ],
          [
            "ALTER TABLE "effect_biz_customer_profiles" ADD COLUMN "shipping_method" text",
            "ALTER TABLE "effect_biz_customer_profiles" ADD COLUMN "account_category" text",
            "ALTER TABLE "effect_biz_supplier_profiles" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of parties on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(PartyDirectory.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_parties" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "display_name" text NOT NULL,
          "details" jsonb NOT NULL,
          "roles" jsonb NOT NULL,
          "identifiers" jsonb NOT NULL,
          "addresses" jsonb NOT NULL,
          "contact_mechanisms" jsonb NOT NULL,
          "relationships" jsonb NOT NULL,
          "accounts" jsonb NOT NULL,
          "tags" jsonb NOT NULL,
          "extensions" jsonb NOT NULL,
          "merged_into" uuid,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_party_lookups" (
          "tenant_id" uuid NOT NULL,
          "party_id" uuid NOT NULL,
          "kind" text NOT NULL,
          "qualifier" text NOT NULL,
          "value" text NOT NULL
        )",
            "CREATE TABLE "effect_biz_customer_profiles" (
          "id" text PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "party_id" uuid NOT NULL,
          "currency" text,
          "payment_terms" text,
          "tax_treatment" text,
          "credit_limit" jsonb,
          "on_credit_hold" boolean NOT NULL,
          "billing_address_id" uuid,
          "shipping_address_id" uuid,
          "sales_rep_id" uuid,
          "customer_group" text,
          "should_ship_complete" boolean,
          "invoicing" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_supplier_profiles" (
          "id" text PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "party_id" uuid NOT NULL,
          "currency" text,
          "payment_terms" text,
          "tax_treatment" text,
          "lead_time_days" integer,
          "minimum_order" jsonb,
          "remittance_address_id" uuid,
          "category" text,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_parties_tenant_idx" ON "effect_biz_parties" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_parties_display_name_idx" ON "effect_biz_parties" ("tenant_id", "display_name" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_parties_extensions_idx" ON "effect_biz_parties" USING gin ("extensions" jsonb_path_ops)",
            "CREATE INDEX "effect_biz_party_lookups_party_idx" ON "effect_biz_party_lookups" ("tenant_id", "party_id")",
            "CREATE INDEX "effect_biz_party_lookups_value_idx" ON "effect_biz_party_lookups" ("tenant_id", "kind", "value", "qualifier")",
            "CREATE UNIQUE INDEX "effect_biz_party_lookups_key" ON "effect_biz_party_lookups" ("tenant_id", "kind", "qualifier", "value") WHERE "kind" IN ('account', 'identifier')",
            "CREATE INDEX "effect_biz_customer_profiles_tenant_idx" ON "effect_biz_customer_profiles" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_customer_profiles_company_id_idx" ON "effect_biz_customer_profiles" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_customer_profiles_party_id_idx" ON "effect_biz_customer_profiles" ("tenant_id", "party_id", "id")",
            "CREATE INDEX "effect_biz_supplier_profiles_tenant_idx" ON "effect_biz_supplier_profiles" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_supplier_profiles_company_id_idx" ON "effect_biz_supplier_profiles" ("tenant_id", "company_id", "id")",
            "CREATE INDEX "effect_biz_supplier_profiles_party_id_idx" ON "effect_biz_supplier_profiles" ("tenant_id", "party_id", "id")",
          ],
          [
            "ALTER TABLE "effect_biz_customer_profiles" ADD COLUMN "shipping_method" text",
            "ALTER TABLE "effect_biz_customer_profiles" ADD COLUMN "account_category" text",
            "ALTER TABLE "effect_biz_supplier_profiles" ADD COLUMN "account_category" text",
          ],
        ]
      `);
    }),
  );
});
