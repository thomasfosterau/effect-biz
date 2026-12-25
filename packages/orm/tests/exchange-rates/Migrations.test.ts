import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ExchangeRates from "../../src/exchange-rates/ExchangeRates.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of exchange rates on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(ExchangeRates.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_exchange_rates" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "from_currency" text NOT NULL,
          "to_currency" text NOT NULL,
          "rate" text NOT NULL,
          "rate_date" text NOT NULL,
          "source" text NOT NULL,
          "sequence" integer NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE INDEX "effect_biz_exchange_rates_tenant_idx" ON "effect_biz_exchange_rates" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_exchange_rates_rate_date_idx" ON "effect_biz_exchange_rates" ("tenant_id", "rate_date", "id")",
            "CREATE UNIQUE INDEX "effect_biz_exchange_rates_sequence_key" ON "effect_biz_exchange_rates" ("tenant_id", "from_currency", "to_currency", "rate_date", "sequence")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of exchange rates on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(ExchangeRates.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_exchange_rates" (
          "id" uuid PRIMARY KEY,
          "tenant_id" uuid NOT NULL,
          "from_currency" text NOT NULL,
          "to_currency" text NOT NULL,
          "rate" jsonb NOT NULL,
          "rate_date" text NOT NULL,
          "source" text NOT NULL,
          "sequence" integer NOT NULL,
          "version" integer NOT NULL,
          "created_at" timestamptz NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" timestamptz NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" timestamptz
        )",
            "CREATE INDEX "effect_biz_exchange_rates_tenant_idx" ON "effect_biz_exchange_rates" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_exchange_rates_rate_date_idx" ON "effect_biz_exchange_rates" ("tenant_id", "rate_date" COLLATE "C", "id")",
            "CREATE UNIQUE INDEX "effect_biz_exchange_rates_sequence_key" ON "effect_biz_exchange_rates" ("tenant_id", "from_currency", "to_currency", "rate_date", "sequence")",
          ],
        ]
      `);
    }),
  );
});
