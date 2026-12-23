/**
 * The migrator's cases, run on SQLite, on D1's batch commit and on Postgres.
 * Each case has tables of its own: a new database, or a new Postgres schema.
 */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as SqlClient from "effect/sql/SqlClient";
import * as Dialect from "../src/Dialect.ts";
import * as Migrator from "../src/Migrator.ts";
import * as SqlRepository from "../src/SqlRepository.ts";
import type * as SqlUnitOfWork from "../src/SqlUnitOfWork.ts";
import * as Tables from "../src/Tables.ts";
import type { Suite } from "./suite.ts";
import { allWidgets } from "./widgets.ts";

type Services = SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer;

/** A migration that creates `table` with `column`, then runs each of `more` on it. */
const creates = (id: string, table: string, column = "body", ...more: ReadonlyArray<string>) => ({
  id,
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const name = yield* Tables.name(table);
    return [
      sql`CREATE TABLE ${sql(name)} (id integer PRIMARY KEY, ${sql(column)} text)`,
      ...Arr.map(more, (rest) => sql`${sql.literal(rest)} ${sql(name)} (id) VALUES (1)`),
    ];
  }),
});

const module = (
  name: string,
  migrations: ReadonlyArray<Migrator.Migration>,
  dependsOn: ReadonlyArray<string> = [],
): Migrator.Module => ({ name, dependsOn, migrations });

const parties = module("parties", [creates("0001_parties", "parties")]);
const orders = module("orders", [creates("0001_orders", "orders")], ["parties"]);

const rowsOf = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`SELECT id FROM ${sql(yield* Tables.name(table))}`;
  });

/** Runs a case with a Postgres schema of its own, dropped before and after it. */
const isolated =
  (schema: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { name } = yield* Dialect.current;
      if (name !== "postgres") {
        return yield* self;
      }
      yield* sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      yield* sql`CREATE SCHEMA ${sql(schema)}`;
      return yield* self.pipe(
        Effect.updateService(Tables.Current, (naming) => ({
          ...naming,
          schema: Option.some(schema),
        })),
        Effect.ensuring(Effect.orDie(sql`DROP SCHEMA ${sql(schema)} CASCADE`)),
      );
    });

export const migratorSuite = <E>(options: {
  readonly name: string;
  readonly database: Layer.Layer<Services, E>;
  readonly buildPerTest: boolean;
  readonly guard: Suite["guard"];
}): void => {
  const { guard } = options;
  layer(options.database, { buildPerTest: options.buildPerTest })(
    `Migrator on ${options.name}`,
    (it) => {
      it.effect("applies modules in dependency order, and nothing the second time", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const expected = [
            { module: "parties", id: "0001_parties" },
            { module: "orders", id: "0001_orders" },
          ];
          expect(yield* Migrator.run([orders, parties])).toEqual(expected);
          expect(yield* Migrator.run([orders, parties])).toEqual([]);
          expect(yield* rowsOf("orders")).toEqual([]);
        }).pipe(isolated("migrator_order")),
      );

      it.effect("plans without writing, and applies only what is new", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          expect(Arr.map(yield* Migrator.plan([parties]), (step) => step.id)).toEqual([
            "0001_parties",
          ]);
          yield* Migrator.run([parties]);
          const more = module("parties", [...parties.migrations, creates("0002_notes", "notes")]);
          const [step, ...others] = yield* Migrator.plan([more]);
          expect([step?.id, others]).toEqual(["0002_notes", []]);
          expect(step?.statements[0]).toContain("CREATE TABLE");
          expect(yield* Migrator.run([more])).toEqual([{ module: "parties", id: "0002_notes" }]);
        }).pipe(isolated("migrator_plan")),
      );

      it.effect("refuses to run anything when an applied migration changed", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          yield* Migrator.run([parties]);
          const edited = module("parties", [creates("0001_parties", "parties", "title")]);
          const changed = new Migrator.MigrationChanged({ module: "parties", id: "0001_parties" });
          expect(yield* Effect.flip(Migrator.run([edited, orders]))).toEqual(changed);
          expect(yield* Effect.flip(Migrator.plan([edited, orders]))).toEqual(changed);
          expect(Arr.map(yield* Migrator.plan([parties, orders]), (step) => step.module)).toEqual([
            "orders",
          ]);
        }).pipe(isolated("migrator_changed")),
      );

      it.effect("rolls a failed migration back whole, keeps those before it, and resumes", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const insert = "INSERT INTO";
          const failing = module("notes", [creates("0001_notes", "notes", "body", insert, insert)]);
          const failure = yield* Effect.flip(Migrator.run([parties, failing]));
          expect(failure).toMatchObject({
            _tag: "MigrationFailed",
            module: "notes",
            id: "0001_notes",
          });
          const fixed = module("notes", [creates("0001_notes", "notes", "body", insert)]);
          expect(yield* Migrator.run([parties, fixed])).toEqual([
            { module: "notes", id: "0001_notes" },
          ]);
          expect(yield* rowsOf("notes")).toEqual([{ id: 1 }]);
        }).pipe(isolated("migrator_failed")),
      );

      it.effect("applies each migration once when several instances start together", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const applied = yield* Effect.all(
            Arr.makeBy(5, () => Migrator.run([parties, orders])),
            {
              concurrency: "unbounded",
            },
          );
          expect(
            Arr.sort(
              Arr.map(Arr.flatten(applied), (step) => step.id),
              Order.String,
            ),
          ).toEqual(["0001_orders", "0001_parties"]);
        }).pipe(isolated("migrator_together")),
      );

      it.effect("runs a repository's indexes", (ctx) =>
        Effect.gen(function* () {
          yield* guard(ctx);
          const table = yield* Tables.name("widgets");
          const indexed = module("widgets", [
            {
              id: "0001_widgets",
              statements: Effect.gen(function* () {
                const sql = yield* SqlClient.SqlClient;
                return [
                  sql`CREATE TABLE ${sql(table)} (id text PRIMARY KEY, tenant_id text, widget_code text)`,
                  ...(yield* SqlRepository.indexes({ ...allWidgets, table }, ["code"])),
                ];
              }),
            },
          ]);
          expect(yield* Migrator.run([indexed])).toHaveLength(1);
        }).pipe(isolated("migrator_indexes")),
      );
    },
  );
};
