/** Integration: the webhook inbox, on SQLite and D1's batch commit, and the SQL of its table. */
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import * as WebhookInbox from "../src/WebhookInbox.ts";
import { batch, sqlite } from "./databases.ts";
import { sqlOf, writing } from "./migrating.ts";
import { webhookInboxSuite } from "./webhookInboxSuite.ts";

webhookInboxSuite(sqlite);
webhookInboxSuite(batch);

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of the webhook inbox on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(WebhookInbox.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_webhook_inbox" (
          "tenant_id" text NOT NULL,
          "provider" text NOT NULL,
          "event_id" text NOT NULL,
          "marked_at" text NOT NULL,
          CONSTRAINT "effect_biz_webhook_inbox_pkey" PRIMARY KEY ("tenant_id", "provider", "event_id")
        )",
            "CREATE INDEX "effect_biz_webhook_inbox_marked_at_idx" ON "effect_biz_webhook_inbox" ("marked_at")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of the webhook inbox on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(WebhookInbox.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_webhook_inbox" (
          "tenant_id" uuid NOT NULL,
          "provider" text NOT NULL,
          "event_id" text NOT NULL,
          "marked_at" timestamptz NOT NULL,
          CONSTRAINT "effect_biz_webhook_inbox_pkey" PRIMARY KEY ("tenant_id", "provider", "event_id")
        )",
            "CREATE INDEX "effect_biz_webhook_inbox_marked_at_idx" ON "effect_biz_webhook_inbox" ("marked_at")",
          ],
        ]
      `);
    }),
  );
});
