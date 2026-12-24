import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as CoreTables from "@thomasfosterau/effect-biz/sql/Tables";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Migrations from "../src/Migrations.ts";
import * as Tables from "../src/Tables.ts";
import { module } from "./vouchers.ts";

/** The SQL of each migration of a module. */
const sqlOf = ({ migrations }: Migrator.Module) =>
  Effect.forEach(
    migrations,
    ({ statements }) =>
      Effect.map(
        statements,
        Arr.map((statement) => statement.compile()[0]),
      ),
    { concurrency: 1 },
  );

/** A client to build statements with; what they say follows the dialect beside it. */
const writing = (dialect: Dialect.Name, naming: Parameters<typeof CoreTables.layer>[0] = {}) =>
  Layer.mergeAll(Dialect.layerAs(dialect), CoreTables.layer(naming)).pipe(
    Layer.provideMerge(Testing.layerSqlite),
  );

/**
 * A host's database records a checksum of this SQL, so an upgrade of
 * effect-orm that writes it otherwise would refuse to migrate: these change
 * only with a fix that keeps it.
 */
layer(writing("sqlite"))("the SQL of a first version on SQLite and D1", (it) => {
  it.effect("does not change", () =>
    Effect.gen(function* () {
      expect(yield* sqlOf(module)).toMatchInlineSnapshot(`
        [
          [
            "CREATE TABLE "effect_biz_vouchers" (
          "id" text PRIMARY KEY,
          "tenant_id" text NOT NULL,
          "memo" text NOT NULL,
          "record_key" text,
          "number" text,
          "is_posted" integer NOT NULL,
          "rate" text NOT NULL,
          "weight" double precision NOT NULL,
          "posted_at" text NOT NULL,
          "lines" text NOT NULL,
          "extensions" text NOT NULL,
          "version" integer NOT NULL,
          "created_at" text NOT NULL,
          "created_by" text NOT NULL,
          "updated_at" text NOT NULL,
          "updated_by" text NOT NULL,
          "archived_at" text
        )",
            "CREATE TABLE "effect_biz_voucher_lines" (
          "tenant_id" text NOT NULL,
          "voucher_id" text NOT NULL,
          "account" text NOT NULL,
          "amount" bigint NOT NULL
        )",
            "CREATE INDEX "effect_biz_vouchers_tenant_idx" ON "effect_biz_vouchers" ("tenant_id", "id")",
            "CREATE INDEX "effect_biz_vouchers_memo_idx" ON "effect_biz_vouchers" ("tenant_id", "memo", "id")",
            "CREATE INDEX "effect_biz_vouchers_number_idx" ON "effect_biz_vouchers" ("tenant_id", "number", "id")",
            "CREATE INDEX "effect_biz_vouchers_is_posted_idx" ON "effect_biz_vouchers" ("tenant_id", "is_posted", "id")",
            "CREATE INDEX "effect_biz_vouchers_rate_idx" ON "effect_biz_vouchers" ("tenant_id", (CAST("rate" AS REAL)), "id")",
            "CREATE INDEX "effect_biz_vouchers_weight_idx" ON "effect_biz_vouchers" ("tenant_id", "weight", "id")",
            "CREATE INDEX "effect_biz_vouchers_posted_at_idx" ON "effect_biz_vouchers" ("tenant_id", "posted_at", "id")",
            "CREATE UNIQUE INDEX "effect_biz_vouchers_key_key" ON "effect_biz_vouchers" ("tenant_id", "record_key")",
            "CREATE UNIQUE INDEX "effect_biz_vouchers_number_key" ON "effect_biz_vouchers" ("tenant_id", "number")",
            "CREATE INDEX "effect_biz_voucher_lines_account_idx" ON "effect_biz_voucher_lines" ("tenant_id", "account")",
          ],
        ]
      `);
    }),
  );
});

layer(writing("postgres", { schema: "erp", prefix: "" }))(
  "the SQL of a first version on Postgres, in a schema",
  (it) => {
    it.effect("does not change, and leaves the schema to the host", () =>
      Effect.gen(function* () {
        expect(yield* sqlOf(module)).toMatchInlineSnapshot(`
          [
            [
              "CREATE TABLE "erp"."vouchers" (
            "id" uuid PRIMARY KEY,
            "tenant_id" uuid NOT NULL,
            "memo" text NOT NULL,
            "record_key" text,
            "number" text,
            "is_posted" boolean NOT NULL,
            "rate" numeric NOT NULL,
            "weight" double precision NOT NULL,
            "posted_at" timestamptz NOT NULL,
            "lines" jsonb NOT NULL,
            "extensions" jsonb NOT NULL,
            "version" integer NOT NULL,
            "created_at" timestamptz NOT NULL,
            "created_by" text NOT NULL,
            "updated_at" timestamptz NOT NULL,
            "updated_by" text NOT NULL,
            "archived_at" timestamptz
          )",
              "CREATE TABLE "erp"."voucher_lines" (
            "tenant_id" uuid NOT NULL,
            "voucher_id" uuid NOT NULL,
            "account" text NOT NULL,
            "amount" bigint NOT NULL
          )",
              "CREATE INDEX "vouchers_tenant_idx" ON "erp"."vouchers" ("tenant_id", "id")",
              "CREATE INDEX "vouchers_memo_idx" ON "erp"."vouchers" ("tenant_id", "memo" COLLATE "C", "id")",
              "CREATE INDEX "vouchers_number_idx" ON "erp"."vouchers" ("tenant_id", "number" COLLATE "C", "id")",
              "CREATE INDEX "vouchers_is_posted_idx" ON "erp"."vouchers" ("tenant_id", "is_posted", "id")",
              "CREATE INDEX "vouchers_rate_idx" ON "erp"."vouchers" ("tenant_id", "rate", "id")",
              "CREATE INDEX "vouchers_weight_idx" ON "erp"."vouchers" ("tenant_id", "weight", "id")",
              "CREATE INDEX "vouchers_posted_at_idx" ON "erp"."vouchers" ("tenant_id", "posted_at", "id")",
              "CREATE UNIQUE INDEX "vouchers_key_key" ON "erp"."vouchers" ("tenant_id", "record_key")",
              "CREATE UNIQUE INDEX "vouchers_number_key" ON "erp"."vouchers" ("tenant_id", "number")",
              "CREATE INDEX "voucher_lines_account_idx" ON "erp"."voucher_lines" ("tenant_id", "account")",
            ],
          ]
        `);
      }),
    );
  },
);

const versions = (destructive: boolean) =>
  Migrations.make({
    name: "tags",
    dependsOn: [],
    versions: [
      {
        id: "0001",
        declared: Tables.make((declare) => [
          declare.table("tags", { label: declare.text(Schema.String) }),
        ]),
      },
      {
        id: "0002",
        destructive,
        declared: Tables.make((declare) => [
          declare.table("tags", { name: declare.text(Schema.String).nullable() }),
        ]),
      },
    ],
  });

layer(writing("postgres"))("a later version", (it) => {
  it.effect("drops nothing, as a renamed column would, unless it says so", () =>
    Effect.gen(function* () {
      expect(Exit.isFailure(yield* Effect.exit(sqlOf(versions(false))))).toBe(true);
      expect((yield* sqlOf(versions(true)))[1]).toEqual([
        'ALTER TABLE "effect_biz_tags" ADD COLUMN "name" text',
        'ALTER TABLE "effect_biz_tags" DROP COLUMN "label"',
      ]);
    }),
  );
});

layer(Testing.layerSqlite)("the indexes of findIndexes", (it) => {
  it.effect("are of what find orders by, so a page needs no sort", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [statements = []] = yield* sqlOf(module);
      yield* Effect.forEach(statements, (statement) => sql.unsafe(statement), { concurrency: 1 });
      const plan = yield* sql<{
        readonly detail: string;
      }>`EXPLAIN QUERY PLAN SELECT * FROM effect_biz_vouchers WHERE tenant_id = 'a' ORDER BY CAST(rate AS REAL), id`;
      expect(Arr.map(plan, ({ detail }) => detail)).toEqual([
        "SEARCH effect_biz_vouchers USING INDEX effect_biz_vouchers_rate_idx (tenant_id=?)",
      ]);
    }),
  );
});
