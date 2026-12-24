/** The stores the party suites run over: in memory, and each SQL dialect. */
import { layer } from "@effect/vitest";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz/sql/Testing";
import * as TestingPostgres from "@thomasfosterau/effect-biz/sql/TestingPostgres";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import type * as SqlClient from "effect/sql/SqlClient";
import * as PartyRepository from "../../src/party/PartyRepository.ts";
import * as ProfileRepository from "../../src/party/ProfileRepository.ts";
import * as Sql from "../../src/party/Sql.ts";
import { layerWith } from "./fixtures.ts";

/** What a store holds, and the unit of work over it. */
export type Stored =
  | PartyRepository.PartyRepository
  | ProfileRepository.ProfileRepository
  | Company.CompanyRepository
  | Outbox.Outbox
  | UnitOfWork.UnitOfWork;

/** A store under test. */
export interface Store {
  readonly name: string;
  /** Its services, new and empty each time it is built. */
  readonly layer: Layer.Layer<Stored>;
  /** Skips a case where the database is not there. */
  readonly guard: (skip: () => void) => Effect.Effect<void>;
}

/** Core's and the party module's in-memory layers. */
export const memory: Store = {
  name: "memory",
  layer: Layer.mergeAll(
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    Company.layerMemory,
    Outbox.layerMemory,
    UnitOfWork.layerMemory,
  ),
  guard: () => Effect.void,
};

type Database = SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer;

/** The SQL layers over a database, its tables created. */
const migrated = <E>(
  database: Layer.Layer<Database | UnitOfWork.UnitOfWork, E>,
): Layer.Layer<Stored> =>
  Layer.mergeAll(
    Sql.layer,
    SqlCompanies.layer,
    SqlOutbox.layer(),
    Layer.effectDiscard(Migrator.run([Foundation.module, Sql.module])),
  ).pipe(Layer.provideMerge(database), Layer.orDie);

/** SQLite, in memory. */
export const sqlite: Store = {
  name: "SQLite",
  layer: migrated(SqlUnitOfWork.layer().pipe(Layer.provideMerge(Testing.layerSqlite))),
  guard: () => Effect.void,
};

/** D1's batch commit, on SQLite: D1 has no in-process database, and its SQL is SQLite's. */
export const d1: Store = {
  name: "D1's batch commit, on SQLite",
  layer: migrated(
    SqlUnitOfWork.layerBatch().pipe(
      Layer.provideMerge(Testing.layerBatch),
      Layer.provideMerge(Testing.layerSqlite),
    ),
  ),
  guard: () => Effect.void,
};

const postgresUrl = Config.option(Config.Redacted(TestingPostgres.urlVariable));

/** The scratch database `EFFECT_BIZ_PG_URL` names, in a schema of each case's own; every case skips without it. */
export const postgres: Store = {
  name: "Postgres",
  layer: Layer.unwrap(
    Effect.map(
      Effect.orDie(postgresUrl),
      Option.match({
        onNone: () => sqlite.layer,
        onSome: () =>
          migrated(
            SqlUnitOfWork.layer().pipe(
              Layer.provideMerge(TestingPostgres.layerSchema),
              Layer.provideMerge(TestingPostgres.layerPostgres),
            ),
          ),
      }),
    ),
  ),
  guard: (skip) =>
    Effect.flatMap(Effect.orDie(postgresUrl), (url) =>
      Option.isSome(url) ? Effect.void : Effect.sync(skip),
    ),
};

/** Registers a case of a suite, as `it.effect` does. */
export interface Cases<R> {
  readonly effect: <A, E>(name: string, run: () => Effect.Effect<A, E, R | Scope.Scope>) => void;
}

/** The party services over a store, new for each case, on a live clock: a command that conflicts waits before it runs again. */
export const suite =
  (store: Store, authorizer = Authorization.layerPermissive) =>
  (
    name: string,
    cases: (it: Cases<Layer.Success<ReturnType<typeof layerWith>> | Stored>) => void,
  ): void =>
    layer(layerWith(authorizer).pipe(Layer.provideMerge(store.layer)), {
      buildPerTest: true,
      excludeTestServices: true,
    })(`${name} on ${store.name}`, (it) => {
      cases({
        effect: (label, run) =>
          it.effect(label, (ctx) =>
            Effect.andThen(
              store.guard(() => ctx.skip(`${TestingPostgres.urlVariable} is not set`)),
              run(),
            ),
          ),
      });
    });
