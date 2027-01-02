import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as StockReports from "../../src/inventory/StockReports.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of the reports of inventory on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(StockReports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_inventory_stock_movements" (
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text NOT NULL,
          "month" text NOT NULL,
          "warehouse_id" text NOT NULL,
          "variant_id" text NOT NULL,
          "kind" text NOT NULL,
          "in_whole" bigint NOT NULL,
          "in_fraction" bigint NOT NULL,
          "out_whole" bigint NOT NULL,
          "out_fraction" bigint NOT NULL,
          "change_whole" bigint NOT NULL,
          "change_fraction" bigint NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_inventory_stock_movements_record_key" ON "effect_biz_inventory_stock_movements" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_inventory_stock_movements_day_idx" ON "effect_biz_inventory_stock_movements" ("tenant_id", "company_id", "day")",
            "CREATE INDEX "effect_biz_inventory_stock_movements_variant_id_day_idx" ON "effect_biz_inventory_stock_movements" ("tenant_id", "company_id", "variant_id", "day")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of the reports of inventory on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(StockReports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_inventory_stock_movements" (
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text COLLATE "C" NOT NULL,
          "month" text COLLATE "C" NOT NULL,
          "warehouse_id" text COLLATE "C" NOT NULL,
          "variant_id" text COLLATE "C" NOT NULL,
          "kind" text COLLATE "C" NOT NULL,
          "in_whole" bigint NOT NULL,
          "in_fraction" bigint NOT NULL,
          "out_whole" bigint NOT NULL,
          "out_fraction" bigint NOT NULL,
          "change_whole" bigint NOT NULL,
          "change_fraction" bigint NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_inventory_stock_movements_record_key" ON "effect_biz_inventory_stock_movements" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_inventory_stock_movements_day_idx" ON "effect_biz_inventory_stock_movements" ("tenant_id", "company_id", "day")",
            "CREATE INDEX "effect_biz_inventory_stock_movements_variant_id_day_idx" ON "effect_biz_inventory_stock_movements" ("tenant_id", "company_id", "variant_id", "day")",
          ],
        ]
      `);
    }),
  );
});
