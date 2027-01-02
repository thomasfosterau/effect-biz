import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Workflow from "../../src/workflow/Workflow.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the workflow module's versions on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Workflow.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_approval_policies" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "document_type" text NOT NULL,
          "rules" text NOT NULL,
          "allows_self_approval" integer NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_approval_requests" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "document" text NOT NULL,
          "attributes" text NOT NULL,
          "requested_by" text NOT NULL,
          "requested_at" text NOT NULL,
          "policy_id" text NOT NULL,
          "rule" text NOT NULL,
          "allows_self_approval" integer NOT NULL,
          "steps" text NOT NULL,
          "current_step" integer NOT NULL,
          "status" text NOT NULL,
          "history" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_approval_waiting" (
          "tenant_id" text NOT NULL,
          "request_id" text NOT NULL,
          "account_type" text NOT NULL,
          "account_id" text NOT NULL
        )",
            "CREATE TABLE "effect_biz_approval_delegations" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "approver" text NOT NULL,
          "delegate" text NOT NULL,
          "starts_at" text NOT NULL,
          "ends_at" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_approval_policies_tenant_idx" ON "effect_biz_approval_policies" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_approval_policies_document_type_key" ON "effect_biz_approval_policies" ("tenant_id", "company_id", "document_type") WHERE "archived_at" IS NULL",
            "CREATE INDEX "effect_biz_approval_requests_tenant_idx" ON "effect_biz_approval_requests" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_approval_requests_requested_at_idx" ON "effect_biz_approval_requests" ("tenant_id", "requested_at", "id")",
            "CREATE INDEX "effect_biz_approval_requests_document_idx" ON "effect_biz_approval_requests" ("tenant_id", ("document" ->> 'entityKind'), ("document" ->> 'entityId'), "requested_at", "id")",
            "CREATE INDEX "effect_biz_approval_requests_requested_by_idx" ON "effect_biz_approval_requests" ("tenant_id", ("requested_by" ->> 'type'), ("requested_by" ->> 'id'), "requested_at", "id")",
            "CREATE UNIQUE INDEX "effect_biz_approval_requests_pending_key" ON "effect_biz_approval_requests" ("tenant_id", ("document" ->> 'entityKind'), ("document" ->> 'entityId')) WHERE "status" = 'pending'",
            "CREATE UNIQUE INDEX "effect_biz_approval_waiting_account_key" ON "effect_biz_approval_waiting" ("tenant_id", "account_type", "account_id", "request_id")",
            "CREATE INDEX "effect_biz_approval_waiting_request_idx" ON "effect_biz_approval_waiting" ("tenant_id", "request_id")",
            "CREATE INDEX "effect_biz_approval_delegations_tenant_idx" ON "effect_biz_approval_delegations" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_approval_delegations_starts_at_idx" ON "effect_biz_approval_delegations" ("tenant_id", "starts_at", "id")",
            "CREATE INDEX "effect_biz_approval_delegations_approver_idx" ON "effect_biz_approval_delegations" ("tenant_id", ("approver" ->> 'type'), ("approver" ->> 'id'), "id")",
            "CREATE INDEX "effect_biz_approval_delegations_delegate_idx" ON "effect_biz_approval_delegations" ("tenant_id", ("delegate" ->> 'type'), ("delegate" ->> 'id'), "id")",
          ],
          [
            "CREATE TABLE "effect_biz_workflow_processes" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "name" text NOT NULL,
          "document_id" text NOT NULL,
          "company_id" text,
          "status" text NOT NULL,
          "waiting_for" text NOT NULL,
          "started_at" text NOT NULL,
          "ended_at" text,
          "history" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_workflow_processes_tenant_idx" ON "effect_biz_workflow_processes" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_workflow_processes_started_at_idx" ON "effect_biz_workflow_processes" ("tenant_id", "started_at", "id")",
            "CREATE INDEX "effect_biz_workflow_processes_document_idx" ON "effect_biz_workflow_processes" ("tenant_id", "document_id", "started_at", "id")",
            "CREATE INDEX "effect_biz_workflow_processes_status_idx" ON "effect_biz_workflow_processes" ("tenant_id", "status", "name", "started_at", "id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the workflow module's versions on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Workflow.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_approval_policies" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "document_type" text NOT NULL,
          "rules" jsonb NOT NULL,
          "allows_self_approval" boolean NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_approval_requests" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "document" jsonb NOT NULL,
          "attributes" jsonb NOT NULL,
          "requested_by" jsonb NOT NULL,
          "requested_at" timestamptz NOT NULL,
          "policy_id" uuid NOT NULL,
          "rule" text NOT NULL,
          "allows_self_approval" boolean NOT NULL,
          "steps" jsonb NOT NULL,
          "current_step" integer NOT NULL,
          "status" text NOT NULL,
          "history" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_approval_waiting" (
          "tenant_id" uuid NOT NULL,
          "request_id" uuid NOT NULL,
          "account_type" text NOT NULL,
          "account_id" text NOT NULL
        )",
            "CREATE TABLE "effect_biz_approval_delegations" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "approver" jsonb NOT NULL,
          "delegate" jsonb NOT NULL,
          "starts_at" timestamptz NOT NULL,
          "ends_at" timestamptz,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_approval_policies_tenant_idx" ON "effect_biz_approval_policies" ("tenant_id", "id")",
            "CREATE UNIQUE INDEX "effect_biz_approval_policies_document_type_key" ON "effect_biz_approval_policies" ("tenant_id", "company_id", "document_type") WHERE "archived_at" IS NULL",
            "CREATE INDEX "effect_biz_approval_requests_tenant_idx" ON "effect_biz_approval_requests" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_approval_requests_requested_at_idx" ON "effect_biz_approval_requests" ("tenant_id", "requested_at", "id")",
            "CREATE INDEX "effect_biz_approval_requests_document_idx" ON "effect_biz_approval_requests" ("tenant_id", ("document" ->> 'entityKind'), ("document" ->> 'entityId'), "requested_at", "id")",
            "CREATE INDEX "effect_biz_approval_requests_requested_by_idx" ON "effect_biz_approval_requests" ("tenant_id", ("requested_by" ->> 'type'), ("requested_by" ->> 'id'), "requested_at", "id")",
            "CREATE UNIQUE INDEX "effect_biz_approval_requests_pending_key" ON "effect_biz_approval_requests" ("tenant_id", ("document" ->> 'entityKind'), ("document" ->> 'entityId')) WHERE "status" = 'pending'",
            "CREATE UNIQUE INDEX "effect_biz_approval_waiting_account_key" ON "effect_biz_approval_waiting" ("tenant_id", "account_type", "account_id", "request_id")",
            "CREATE INDEX "effect_biz_approval_waiting_request_idx" ON "effect_biz_approval_waiting" ("tenant_id", "request_id")",
            "CREATE INDEX "effect_biz_approval_delegations_tenant_idx" ON "effect_biz_approval_delegations" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_approval_delegations_starts_at_idx" ON "effect_biz_approval_delegations" ("tenant_id", "starts_at", "id")",
            "CREATE INDEX "effect_biz_approval_delegations_approver_idx" ON "effect_biz_approval_delegations" ("tenant_id", ("approver" ->> 'type'), ("approver" ->> 'id'), "id")",
            "CREATE INDEX "effect_biz_approval_delegations_delegate_idx" ON "effect_biz_approval_delegations" ("tenant_id", ("delegate" ->> 'type'), ("delegate" ->> 'id'), "id")",
          ],
          [
            "CREATE TABLE "effect_biz_workflow_processes" (
          "id" text PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "name" text NOT NULL,
          "document_id" text NOT NULL,
          "company_id" uuid,
          "status" text NOT NULL,
          "waiting_for" jsonb NOT NULL,
          "started_at" timestamptz NOT NULL,
          "ended_at" timestamptz,
          "history" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_workflow_processes_tenant_idx" ON "effect_biz_workflow_processes" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_workflow_processes_started_at_idx" ON "effect_biz_workflow_processes" ("tenant_id", "started_at", "id")",
            "CREATE INDEX "effect_biz_workflow_processes_document_idx" ON "effect_biz_workflow_processes" ("tenant_id", "document_id", "started_at", "id")",
            "CREATE INDEX "effect_biz_workflow_processes_status_idx" ON "effect_biz_workflow_processes" ("tenant_id", "status", "name", "started_at", "id")",
          ],
        ]
      `);
    }),
  );
});
