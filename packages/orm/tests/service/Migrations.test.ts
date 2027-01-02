import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Service from "../../src/service/Service.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the ticket module's versions on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Service.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_tickets" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "number" text NOT NULL,
          "subject" text NOT NULL,
          "category" text,
          "channel" text NOT NULL,
          "priority" text NOT NULL,
          "status" text NOT NULL,
          "requester" text NOT NULL,
          "organisation_id" text,
          "assignee" text,
          "articles" text NOT NULL,
          "opened_at" text NOT NULL,
          "last_message_at" text NOT NULL,
          "milestones" text NOT NULL,
          "last_milestone_at" text NOT NULL,
          "extensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_ticket_messages" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "ticket_id" text NOT NULL,
          "author" text NOT NULL,
          "visibility" text NOT NULL,
          "body" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_tickets_tenant_idx" ON "effect_biz_tickets" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_tickets_opened_at_idx" ON "effect_biz_tickets" ("tenant_id", "opened_at", "id")",
            "CREATE INDEX "effect_biz_tickets_last_message_at_idx" ON "effect_biz_tickets" ("tenant_id", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_number_idx" ON "effect_biz_tickets" ("tenant_id", "number", "id")",
            "CREATE INDEX "effect_biz_tickets_status_idx" ON "effect_biz_tickets" ("tenant_id", "status", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_requester_idx" ON "effect_biz_tickets" ("tenant_id", ("requester" ->> 'partyId'), "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_organisation_idx" ON "effect_biz_tickets" ("tenant_id", "organisation_id", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_assignee_idx" ON "effect_biz_tickets" ("tenant_id", ("assignee" ->> 'type'), ("assignee" ->> 'id'), "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_guest_email_idx" ON "effect_biz_tickets" ("tenant_id", (lower("requester" -> 'guest' ->> 'email')), "id")",
            "CREATE INDEX "effect_biz_ticket_messages_tenant_idx" ON "effect_biz_ticket_messages" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ticket_messages_ticket_id_idx" ON "effect_biz_ticket_messages" ("tenant_id", "ticket_id", "id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "language" text",
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "queue_id" text",
            "CREATE TABLE "effect_biz_ticket_queues" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "name" text NOT NULL,
          "members" text NOT NULL,
          "assignment" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_ticket_routing" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "rules" text NOT NULL,
          "default_queue_id" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_ticket_queue_turns" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "last" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_tickets_queue_idx" ON "effect_biz_tickets" ("tenant_id", "queue_id", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_ticket_queues_tenant_idx" ON "effect_biz_ticket_queues" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ticket_queues_name_idx" ON "effect_biz_ticket_queues" ("tenant_id", "name", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ticket_routing_company_key" ON "effect_biz_ticket_routing" ("tenant_id", "company_id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "clocks" text",
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "due_at" text",
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "alert_at" text",
            "CREATE TABLE "effect_biz_ticket_targets" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "hours" text NOT NULL,
          "targets" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_tickets_due_at_idx" ON "effect_biz_tickets" ("tenant_id", "due_at", "id")",
            "CREATE INDEX "effect_biz_tickets_alert_at_idx" ON "effect_biz_tickets" ("tenant_id", "alert_at", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ticket_targets_company_key" ON "effect_biz_ticket_targets" ("tenant_id", "company_id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "rating" text",
            "CREATE TABLE "effect_biz_ticket_canned_responses" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "name" text NOT NULL,
          "body" text NOT NULL,
          "articles" text NOT NULL,
          "queue_ids" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_ticket_canned_responses_tenant_idx" ON "effect_biz_ticket_canned_responses" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ticket_canned_responses_name_idx" ON "effect_biz_ticket_canned_responses" ("tenant_id", "name", "id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "records" text",
            "CREATE TABLE "effect_biz_ticket_records" (
          "tenant_id" text NOT NULL,
          "ticket_id" text NOT NULL,
          "type" text NOT NULL,
          "record_id" text NOT NULL,
          "system" text
        )",
            "CREATE INDEX "effect_biz_ticket_records_ticket_idx" ON "effect_biz_ticket_records" ("tenant_id", "ticket_id")",
            "CREATE INDEX "effect_biz_ticket_records_record_idx" ON "effect_biz_ticket_records" ("tenant_id", "type", "record_id")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the ticket module's versions on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Service.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_tickets" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "number" text NOT NULL,
          "subject" text NOT NULL,
          "category" text,
          "channel" text NOT NULL,
          "priority" text NOT NULL,
          "status" text NOT NULL,
          "requester" jsonb NOT NULL,
          "organisation_id" text,
          "assignee" jsonb,
          "articles" jsonb NOT NULL,
          "opened_at" timestamptz NOT NULL,
          "last_message_at" timestamptz NOT NULL,
          "milestones" jsonb NOT NULL,
          "last_milestone_at" timestamptz NOT NULL,
          "extensions" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_ticket_messages" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "ticket_id" uuid NOT NULL,
          "author" jsonb NOT NULL,
          "visibility" text NOT NULL,
          "body" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_tickets_tenant_idx" ON "effect_biz_tickets" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_tickets_opened_at_idx" ON "effect_biz_tickets" ("tenant_id", "opened_at", "id")",
            "CREATE INDEX "effect_biz_tickets_last_message_at_idx" ON "effect_biz_tickets" ("tenant_id", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_number_idx" ON "effect_biz_tickets" ("tenant_id", "number", "id")",
            "CREATE INDEX "effect_biz_tickets_status_idx" ON "effect_biz_tickets" ("tenant_id", "status", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_requester_idx" ON "effect_biz_tickets" ("tenant_id", ("requester" ->> 'partyId'), "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_organisation_idx" ON "effect_biz_tickets" ("tenant_id", "organisation_id", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_assignee_idx" ON "effect_biz_tickets" ("tenant_id", ("assignee" ->> 'type'), ("assignee" ->> 'id'), "last_message_at", "id")",
            "CREATE INDEX "effect_biz_tickets_guest_email_idx" ON "effect_biz_tickets" ("tenant_id", (lower("requester" -> 'guest' ->> 'email')), "id")",
            "CREATE INDEX "effect_biz_tickets_extensions_idx" ON "effect_biz_tickets" USING gin ("extensions" jsonb_path_ops)",
            "CREATE INDEX "effect_biz_ticket_messages_tenant_idx" ON "effect_biz_ticket_messages" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ticket_messages_ticket_id_idx" ON "effect_biz_ticket_messages" ("tenant_id", "ticket_id", "id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "language" text",
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "queue_id" uuid",
            "CREATE TABLE "effect_biz_ticket_queues" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "name" text NOT NULL,
          "members" jsonb NOT NULL,
          "assignment" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_ticket_routing" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "rules" jsonb NOT NULL,
          "default_queue_id" uuid,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_ticket_queue_turns" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "last" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_tickets_queue_idx" ON "effect_biz_tickets" ("tenant_id", "queue_id", "last_message_at", "id")",
            "CREATE INDEX "effect_biz_ticket_queues_tenant_idx" ON "effect_biz_ticket_queues" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ticket_queues_name_idx" ON "effect_biz_ticket_queues" ("tenant_id", "name" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_ticket_routing_company_key" ON "effect_biz_ticket_routing" ("tenant_id", "company_id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "clocks" jsonb",
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "due_at" timestamptz",
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "alert_at" timestamptz",
            "CREATE TABLE "effect_biz_ticket_targets" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "hours" jsonb NOT NULL,
          "targets" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_tickets_due_at_idx" ON "effect_biz_tickets" ("tenant_id", "due_at" NULLS FIRST, "id")",
            "CREATE INDEX "effect_biz_tickets_alert_at_idx" ON "effect_biz_tickets" ("tenant_id", "alert_at" NULLS FIRST, "id")",
            "CREATE UNIQUE INDEX "effect_biz_ticket_targets_company_key" ON "effect_biz_ticket_targets" ("tenant_id", "company_id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "rating" jsonb",
            "CREATE TABLE "effect_biz_ticket_canned_responses" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "name" text NOT NULL,
          "body" text NOT NULL,
          "articles" jsonb NOT NULL,
          "queue_ids" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_ticket_canned_responses_tenant_idx" ON "effect_biz_ticket_canned_responses" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_ticket_canned_responses_name_idx" ON "effect_biz_ticket_canned_responses" ("tenant_id", "name" COLLATE "C", "id")",
          ],
          [
            "ALTER TABLE "effect_biz_tickets" ADD COLUMN "records" jsonb",
            "CREATE TABLE "effect_biz_ticket_records" (
          "tenant_id" uuid NOT NULL,
          "ticket_id" uuid NOT NULL,
          "type" text NOT NULL,
          "record_id" text NOT NULL,
          "system" text
        )",
            "CREATE INDEX "effect_biz_ticket_records_ticket_idx" ON "effect_biz_ticket_records" ("tenant_id", "ticket_id")",
            "CREATE INDEX "effect_biz_ticket_records_record_idx" ON "effect_biz_ticket_records" ("tenant_id", "type", "record_id")",
          ],
        ]
      `);
    }),
  );
});
