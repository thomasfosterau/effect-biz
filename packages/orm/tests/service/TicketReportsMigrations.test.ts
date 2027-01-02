import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TicketReports from "../../src/service/TicketReports.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of the reports of support on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(TicketReports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_ticket_target_facts" (
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text NOT NULL,
          "month" text NOT NULL,
          "kind" text NOT NULL,
          "outcome" text NOT NULL,
          "priority" text NOT NULL,
          "queue" text NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_ticket_target_facts_record_key" ON "effect_biz_ticket_target_facts" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_ticket_target_facts_day_idx" ON "effect_biz_ticket_target_facts" ("tenant_id", "company_id", "day")",
          ],
          [
            "CREATE TABLE "effect_biz_ticket_rating_facts" (
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text NOT NULL,
          "month" text NOT NULL,
          "score" text NOT NULL,
          "queue" text NOT NULL,
          "total_whole" bigint NOT NULL,
          "total_fraction" bigint NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_ticket_rating_facts_record_key" ON "effect_biz_ticket_rating_facts" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_ticket_rating_facts_day_idx" ON "effect_biz_ticket_rating_facts" ("tenant_id", "company_id", "day")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of the reports of support on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(TicketReports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_ticket_target_facts" (
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text COLLATE "C" NOT NULL,
          "month" text COLLATE "C" NOT NULL,
          "kind" text COLLATE "C" NOT NULL,
          "outcome" text COLLATE "C" NOT NULL,
          "priority" text COLLATE "C" NOT NULL,
          "queue" text COLLATE "C" NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_ticket_target_facts_record_key" ON "effect_biz_ticket_target_facts" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_ticket_target_facts_day_idx" ON "effect_biz_ticket_target_facts" ("tenant_id", "company_id", "day")",
          ],
          [
            "CREATE TABLE "effect_biz_ticket_rating_facts" (
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text COLLATE "C" NOT NULL,
          "month" text COLLATE "C" NOT NULL,
          "score" text COLLATE "C" NOT NULL,
          "queue" text COLLATE "C" NOT NULL,
          "total_whole" bigint NOT NULL,
          "total_fraction" bigint NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_ticket_rating_facts_record_key" ON "effect_biz_ticket_rating_facts" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_ticket_rating_facts_day_idx" ON "effect_biz_ticket_rating_facts" ("tenant_id", "company_id", "day")",
          ],
        ]
      `);
    }),
  );
});
