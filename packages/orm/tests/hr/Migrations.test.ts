import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Hr from "../../src/hr/Hr.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of hr on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Hr.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_hr_departments" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "parent_id" text,
          "head_id" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_hr_positions" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "title" text NOT NULL,
          "department_id" text,
          "reports_to_id" text,
          "budget" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_hr_employees" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "party_id" text NOT NULL,
          "employee_number" text NOT NULL,
          "starts_on" text NOT NULL,
          "ends_on" text,
          "is_on_leave" integer NOT NULL,
          "work_location" text,
          "department_id" text,
          "position_id" text,
          "manager_id" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_hr_charts" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_hr_departments_tenant_idx" ON "effect_biz_hr_departments" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_departments_name_idx" ON "effect_biz_hr_departments" ("tenant_id", "name", "id")",
            "CREATE UNIQUE INDEX "effect_biz_hr_departments_code_key" ON "effect_biz_hr_departments" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_hr_positions_tenant_idx" ON "effect_biz_hr_positions" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_positions_title_idx" ON "effect_biz_hr_positions" ("tenant_id", "title", "id")",
            "CREATE INDEX "effect_biz_hr_employees_tenant_idx" ON "effect_biz_hr_employees" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_employees_party_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "party_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_hr_employees_number_key" ON "effect_biz_hr_employees" ("tenant_id", "company_id", "employee_number")",
            "CREATE INDEX "effect_biz_hr_employees_department_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "department_id") WHERE "department_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_hr_employees_position_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "position_id") WHERE "position_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_hr_employees_manager_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "manager_id") WHERE "manager_id" IS NOT NULL",
          ],
          [
            "CREATE TABLE "effect_biz_hr_contracts" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "employee_id" text NOT NULL,
          "starts_on" text NOT NULL,
          "ends_on" text,
          "terms" text NOT NULL,
          "variations" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_hr_contracts_tenant_idx" ON "effect_biz_hr_contracts" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_contracts_employee_id_idx" ON "effect_biz_hr_contracts" ("tenant_id", "employee_id", "id")",
          ],
          [
            "CREATE TABLE "effect_biz_hr_personal_records" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "date_of_birth" text,
          "emergency_contacts" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_hr_tax_numbers" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "held" text,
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

layer(writing("postgres"))("the migrations of hr on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Hr.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_hr_departments" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "code" text NOT NULL,
          "name" text NOT NULL,
          "parent_id" uuid,
          "head_id" uuid,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_hr_positions" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "title" text NOT NULL,
          "department_id" uuid,
          "reports_to_id" uuid,
          "budget" numeric NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_hr_employees" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "party_id" uuid NOT NULL,
          "employee_number" text NOT NULL,
          "starts_on" text NOT NULL,
          "ends_on" text,
          "is_on_leave" boolean NOT NULL,
          "work_location" text,
          "department_id" uuid,
          "position_id" uuid,
          "manager_id" uuid,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_hr_charts" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_hr_departments_tenant_idx" ON "effect_biz_hr_departments" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_departments_name_idx" ON "effect_biz_hr_departments" ("tenant_id", "name" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_hr_departments_code_key" ON "effect_biz_hr_departments" ("tenant_id", "company_id", (lower("code")))",
            "CREATE INDEX "effect_biz_hr_positions_tenant_idx" ON "effect_biz_hr_positions" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_positions_title_idx" ON "effect_biz_hr_positions" ("tenant_id", "title" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_hr_employees_tenant_idx" ON "effect_biz_hr_employees" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_employees_party_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "party_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_hr_employees_number_key" ON "effect_biz_hr_employees" ("tenant_id", "company_id", "employee_number")",
            "CREATE INDEX "effect_biz_hr_employees_department_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "department_id") WHERE "department_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_hr_employees_position_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "position_id") WHERE "position_id" IS NOT NULL",
            "CREATE INDEX "effect_biz_hr_employees_manager_id_idx" ON "effect_biz_hr_employees" ("tenant_id", "manager_id") WHERE "manager_id" IS NOT NULL",
          ],
          [
            "CREATE TABLE "effect_biz_hr_contracts" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "employee_id" uuid NOT NULL,
          "starts_on" text NOT NULL,
          "ends_on" text,
          "terms" jsonb NOT NULL,
          "variations" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_hr_contracts_tenant_idx" ON "effect_biz_hr_contracts" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_hr_contracts_employee_id_idx" ON "effect_biz_hr_contracts" ("tenant_id", "employee_id", "id")",
          ],
          [
            "CREATE TABLE "effect_biz_hr_personal_records" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "date_of_birth" text,
          "emergency_contacts" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_hr_tax_numbers" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "held" jsonb,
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
