/** Unit: the SQL of the policies, which a shipped migration's checksum is of, and what is refused. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Migrator from "../../src/sql/Migrator.ts";
import * as RowSecurity from "../../src/sql/RowSecurity.ts";
import * as Testing from "../../src/sql/Testing.ts";
import { sqlOf, writing } from "../migrating.ts";

const moduleOf = (...statements: ReadonlyArray<string>): Migrator.Module => ({
  name: "memos",
  dependsOn: ["core"],
  acrossTenants: ["queue"],
  migrations: [
    {
      id: "0001_create",
      statements: Effect.map(SqlClient.SqlClient, (sql) =>
        Array.map(statements, (statement) => sql.unsafe<object>(statement)),
      ),
    },
  ],
});

const policiesOf = (...statements: ReadonlyArray<string>) =>
  Effect.map(
    Effect.forEach(RowSecurity.migrations([moduleOf(...statements)]), sqlOf, { concurrency: 1 }),
    (modules) => modules[1]?.[0],
  );

layer(writing("postgres", { schema: "erp", prefix: "" }))("the policies on Postgres", (it) => {
  it.effect(
    "gives a policy to each table with a tenant_id, and a way through to those listed",
    () =>
      Effect.gen(function* () {
        expect(
          yield* policiesOf(
            'CREATE TABLE "erp"."memos" (\n  "id" uuid PRIMARY KEY,\n  "tenant_id" uuid NOT NULL\n)',
            'CREATE INDEX "memos_idx" ON "erp"."memos" ("tenant_id")',
            'CREATE TABLE "erp"."queue" (tenant_id uuid NOT NULL)',
            'CREATE TABLE "erp"."shared" (sequence bigint, last_tenant_id uuid)',
          ),
        ).toEqual([
          'ALTER TABLE "erp"."memos" ENABLE ROW LEVEL SECURITY',
          `CREATE POLICY effect_biz_tenant ON "erp"."memos" USING (tenant_id = CAST(NULLIF(current_setting('effect_biz.tenant_id', true), '') AS uuid))`,
          'ALTER TABLE "erp"."queue" ENABLE ROW LEVEL SECURITY',
          `CREATE POLICY effect_biz_tenant ON "erp"."queue" USING (tenant_id = CAST(NULLIF(current_setting('effect_biz.tenant_id', true), '') AS uuid))`,
          `CREATE POLICY effect_biz_across_tenants ON "erp"."queue" USING (current_setting('effect_biz.across_tenants', true) = 'on')`,
        ]);
      }),
  );

  it.effect("never skips a table that it can't read", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(policiesOf("CREATE UNLOGGED TABLE memos (tenant_id uuid)"));
      expect(Exit.hasDies(exit)).toBe(true);
    }),
  );
});

layer(Testing.layerSqlite)("row-level security on SQLite", (it) => {
  it.effect("adds nothing on SQLite, where the client is refused", () =>
    Effect.gen(function* () {
      expect(yield* policiesOf('CREATE TABLE "memos" (tenant_id text)')).toEqual([]);
      const refused = yield* Effect.flip(Layer.build(RowSecurity.layer([])));
      expect(refused._tag).toBe("PostgresRequired");
    }).pipe(Effect.scoped),
  );
});
