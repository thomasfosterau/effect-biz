import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SalesReports from "../../src/sales/SalesReports.ts";
import { sqlOf, writing } from "../migrating.ts";

// Databases record a checksum of this SQL: a change to a snapshot here would
// stop those that have run it from migrating.
layer(writing("sqlite"))("the migrations of the reports of sales on SQLite and D1", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(SalesReports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_sales_bookings" (
          "tenant_id" text NOT NULL,
          "company_id" text NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text NOT NULL,
          "month" text NOT NULL,
          "customer_id" text NOT NULL,
          "sales_rep_id" text NOT NULL,
          "product_id" text NOT NULL,
          "variant_id" text NOT NULL,
          "kind" text NOT NULL,
          "unit" text NOT NULL,
          "currency" text NOT NULL,
          "prices" text NOT NULL,
          "amount_whole" bigint NOT NULL,
          "amount_fraction" bigint NOT NULL,
          "quantity_whole" bigint NOT NULL,
          "quantity_fraction" bigint NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_sales_bookings_record_key" ON "effect_biz_sales_bookings" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_sales_bookings_day_idx" ON "effect_biz_sales_bookings" ("tenant_id", "company_id", "day")",
            "CREATE INDEX "effect_biz_sales_bookings_customer_id_day_idx" ON "effect_biz_sales_bookings" ("tenant_id", "company_id", "customer_id", "day")",
            "CREATE INDEX "effect_biz_sales_bookings_variant_id_day_idx" ON "effect_biz_sales_bookings" ("tenant_id", "company_id", "variant_id", "day")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres"))("the migrations of the reports of sales on Postgres", (it) => {
  it.effect("do not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(SalesReports.module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_sales_bookings" (
          "tenant_id" uuid NOT NULL,
          "company_id" uuid NOT NULL,
          "record_id" text NOT NULL,
          "record_line" integer NOT NULL,
          "day" text COLLATE "C" NOT NULL,
          "month" text COLLATE "C" NOT NULL,
          "customer_id" text COLLATE "C" NOT NULL,
          "sales_rep_id" text COLLATE "C" NOT NULL,
          "product_id" text COLLATE "C" NOT NULL,
          "variant_id" text COLLATE "C" NOT NULL,
          "kind" text COLLATE "C" NOT NULL,
          "unit" text COLLATE "C" NOT NULL,
          "currency" text COLLATE "C" NOT NULL,
          "prices" text COLLATE "C" NOT NULL,
          "amount_whole" bigint NOT NULL,
          "amount_fraction" bigint NOT NULL,
          "quantity_whole" bigint NOT NULL,
          "quantity_fraction" bigint NOT NULL
        )",
            "CREATE UNIQUE INDEX "effect_biz_sales_bookings_record_key" ON "effect_biz_sales_bookings" ("tenant_id", "record_id", "record_line")",
            "CREATE INDEX "effect_biz_sales_bookings_day_idx" ON "effect_biz_sales_bookings" ("tenant_id", "company_id", "day")",
            "CREATE INDEX "effect_biz_sales_bookings_customer_id_day_idx" ON "effect_biz_sales_bookings" ("tenant_id", "company_id", "customer_id", "day")",
            "CREATE INDEX "effect_biz_sales_bookings_variant_id_day_idx" ON "effect_biz_sales_bookings" ("tenant_id", "company_id", "variant_id", "day")",
          ],
        ]
      `);
    }),
  );
});
