/**
 * A module's migrations, written by effect-orm from its declared tables and
 * applied by `./sql/Migrator`.
 *
 * effect-orm's own live migrator needs a transaction, which D1 lacks, so
 * only its renderer is used here: each version's statements commit as one
 * batch, on every dialect, with those of the modules that are still in core.
 *
 * See {@link make} for an example.
 *
 * @module
 */

import * as Dialect from "./sql/Dialect.js";
import type * as Migrator from "./sql/Migrator.js";
import * as Database from "@thomasfosterau/effect-orm/Database";
import * as Migration from "@thomasfosterau/effect-orm/Migration";
import * as Snapshot from "@thomasfosterau/effect-orm/Snapshot";
import { renderer as postgres } from "@thomasfosterau/effect-orm-pg/Migrator";
import { dialect as sqlite } from "@thomasfosterau/effect-orm-sqlite/Migrator";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Tables from "./Tables.js";

/** A module's schema at one version: every table and index it has then. */
export interface Version {
  /** The name of the migration that brings the schema to this version, e.g. `"0001_create_accounts"`. */
  readonly id: string;
  /** All that is declared at this version, not only what is new. */
  readonly declared: Effect.Effect<ReadonlyArray<Tables.Declared>, never, Dialect.Dialect>;
  /** Whether it may drop a table or a column, and what is in it: a defect otherwise. */
  readonly destructive?: boolean;
}

const rendererOf = (dialect: Dialect.Name): Migration.Renderer =>
  dialect === "postgres" ? postgres : sqlite.renderer;

/** What a version declares, but for a Postgres schema, which the host creates. */
const snapshotOf = (
  module: string,
  renderer: Migration.Renderer,
  declared: ReadonlyArray<Tables.Declared>,
): Snapshot.Snapshot => {
  const snapshot = Snapshot.fromDatabase(
    Database.make(module, Database.group(...declared)),
    renderer.dialect,
  );
  return {
    ...snapshot,
    objects: Array.filter(snapshot.objects, ({ kind }) => kind !== Snapshot.namespaceKind),
  };
};

/** The SQL from one version to the next. effect-orm throws for a change the dialect can't make. */
const render = (
  module: string,
  dialect: Dialect.Name,
  before: ReadonlyArray<Tables.Declared>,
  after: ReadonlyArray<Tables.Declared>,
) =>
  Effect.orDie(
    Effect.try({
      try: () => {
        const renderer = rendererOf(dialect);
        const from = snapshotOf(module, renderer, before);
        const to = snapshotOf(module, renderer, after);
        const changes = Snapshot.diff(from, to);
        return { changes, statements: Migration.render(renderer, from, to, changes).statements };
      },
      catch: (cause) => new Cause.UnknownError(cause),
    }),
  );

const migrationOf = (
  module: string,
  { id, declared, destructive = false }: Version,
  previous: Option.Option<Version>,
): Migrator.Migration => ({
  id,
  statements: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const dialect = yield* Dialect.current;
    const before = yield* Option.match(previous, {
      onNone: () => Effect.succeed<ReadonlyArray<Tables.Declared>>([]),
      onSome: (version) => version.declared,
    });
    const { changes, statements } = yield* render(module, dialect.name, before, yield* declared);

    return Array.some(changes, Snapshot.isDestructive) && !destructive
      ? yield* Effect.die(
          `The migration "${module}/${id}" drops: ${Array.map(Array.filter(changes, Snapshot.isDestructive), Snapshot.describe).join("; ")}`,
        )
      : Array.map(statements, (statement) => sql.unsafe<object>(statement));
  }),
});

/**
 * A module of migrations, for the host's `Migrator.run`, from what the
 * module declares at each version. The first version's migration creates
 * everything; each later one's makes the difference from the one before.
 *
 * `Migrator` records a checksum of the SQL, so a version that a release has
 * shipped never changes: keep its declaration as it was and add another.
 *
 * @example
 * ```ts
 * import { Effect, Layer, Schema } from "effect";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 * import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
 * import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
 * import * as Migrations from "@thomasfosterau/effect-biz-orm/Migrations";
 * import * as Tables from "@thomasfosterau/effect-biz-orm/Tables";
 *
 * const module = Migrations.make({
 *   name: "tags",
 *   dependsOn: [],
 *   versions: [
 *     {
 *       id: "0001_create_tags",
 *       declared: Tables.make((declare) => [
 *         declare.table("tags", { label: declare.text(Schema.String) }),
 *       ]),
 *     },
 *     {
 *       id: "0002_add_colour",
 *       declared: Tables.make((declare) => [
 *         declare.table("tags", {
 *           label: declare.text(Schema.String),
 *           colour: declare.text(Schema.String).nullable(),
 *         }),
 *       ]),
 *     },
 *   ],
 * });
 *
 * const program = Effect.map(Migrator.plan([module]), (steps) => steps[1]?.statements);
 * Effect.runPromise(program.pipe(Effect.provide(Testing.layerSqlite))).then(console.log);
 * // ['ALTER TABLE "effect_biz_tags" ADD COLUMN "colour" text']
 * ```
 */
export const make = (options: {
  /** The module's name, unique among those the host installs. */
  readonly name: string;
  /** The modules whose migrations go first: `"core"`, for one that records events. */
  readonly dependsOn: ReadonlyArray<string>;
  /** Its versions, oldest first. */
  readonly versions: ReadonlyArray<Version>;
  /** The tables some of its work reaches for every tenant at once: `Migrator.Module`'s. */
  readonly acrossTenants?: ReadonlyArray<string>;
}): Migrator.Module => ({
  name: options.name,
  dependsOn: options.dependsOn,
  acrossTenants: options.acrossTenants ?? [],
  migrations: Array.map(options.versions, (version, index) =>
    migrationOf(options.name, version, Array.get(options.versions, index - 1)),
  ),
});
