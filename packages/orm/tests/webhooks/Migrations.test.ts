import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Webhooks from "../../src/webhooks/Webhooks.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of webhooks on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Webhooks.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_webhook_endpoints" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "url" text NOT NULL,
          "description" text NOT NULL,
          "types" text NOT NULL,
          "status" text NOT NULL,
          "enabled_at" text NOT NULL,
          "secrets" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_webhook_endpoints_tenant_idx" ON "effect_biz_webhook_endpoints" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_webhook_endpoints_description_idx" ON "effect_biz_webhook_endpoints" ("tenant_id", "description", "id")",
            "CREATE INDEX "effect_biz_webhook_endpoints_status_idx" ON "effect_biz_webhook_endpoints" ("tenant_id", "status", "id")",
          ],
          [
            "CREATE TABLE "effect_biz_webhook_deliveries" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "endpoint_id" text NOT NULL,
          "event_id" text NOT NULL,
          "event_type" text NOT NULL,
          "body" text NOT NULL,
          "status" text NOT NULL,
          "started_at" text NOT NULL,
          "tries" integer NOT NULL,
          "attempts" text NOT NULL,
          "next_attempt_at" text,
          "settled_at" text,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_webhook_queue" (
          "delivery_id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "endpoint_id" text NOT NULL,
          "due_at" text,
          "settled_at" text,
          "delivered_at" text
        )",
            "CREATE INDEX "effect_biz_webhook_deliveries_tenant_idx" ON "effect_biz_webhook_deliveries" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_webhook_deliveries_endpoint_idx" ON "effect_biz_webhook_deliveries" ("tenant_id", "endpoint_id", "started_at", "id")",
            "CREATE UNIQUE INDEX "effect_biz_webhook_deliveries_event_key" ON "effect_biz_webhook_deliveries" ("tenant_id", "event_id", "endpoint_id")",
            "CREATE INDEX "effect_biz_webhook_queue_due_at_idx" ON "effect_biz_webhook_queue" ("due_at")",
            "CREATE INDEX "effect_biz_webhook_queue_settled_at_idx" ON "effect_biz_webhook_queue" ("settled_at")",
            "CREATE INDEX "effect_biz_webhook_queue_delivered_at_idx" ON "effect_biz_webhook_queue" ("tenant_id", "endpoint_id", "delivered_at")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of webhooks on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(Webhooks.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_webhook_endpoints" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "url" text NOT NULL,
          "description" text NOT NULL,
          "types" jsonb NOT NULL,
          "status" text NOT NULL,
          "enabled_at" timestamptz NOT NULL,
          "secrets" jsonb NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_webhook_endpoints_tenant_idx" ON "effect_biz_webhook_endpoints" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_webhook_endpoints_description_idx" ON "effect_biz_webhook_endpoints" ("tenant_id", "description" COLLATE "C", "id")",
            "CREATE INDEX "effect_biz_webhook_endpoints_status_idx" ON "effect_biz_webhook_endpoints" ("tenant_id", "status" COLLATE "C", "id")",
          ],
          [
            "CREATE TABLE "effect_biz_webhook_deliveries" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "endpoint_id" uuid NOT NULL,
          "event_id" uuid NOT NULL,
          "event_type" text NOT NULL,
          "body" text NOT NULL,
          "status" text NOT NULL,
          "started_at" timestamptz NOT NULL,
          "tries" integer NOT NULL,
          "attempts" jsonb NOT NULL,
          "next_attempt_at" timestamptz,
          "settled_at" timestamptz,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE TABLE "effect_biz_webhook_queue" (
          "delivery_id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "endpoint_id" uuid NOT NULL,
          "due_at" timestamptz,
          "settled_at" timestamptz,
          "delivered_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_webhook_deliveries_tenant_idx" ON "effect_biz_webhook_deliveries" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_webhook_deliveries_endpoint_idx" ON "effect_biz_webhook_deliveries" ("tenant_id", "endpoint_id", "started_at", "id")",
            "CREATE UNIQUE INDEX "effect_biz_webhook_deliveries_event_key" ON "effect_biz_webhook_deliveries" ("tenant_id", "event_id", "endpoint_id")",
            "CREATE INDEX "effect_biz_webhook_queue_due_at_idx" ON "effect_biz_webhook_queue" ("due_at")",
            "CREATE INDEX "effect_biz_webhook_queue_settled_at_idx" ON "effect_biz_webhook_queue" ("settled_at")",
            "CREATE INDEX "effect_biz_webhook_queue_delivered_at_idx" ON "effect_biz_webhook_queue" ("tenant_id", "endpoint_id", "delivered_at")",
          ],
        ]
      `);
    }),
  );
});
