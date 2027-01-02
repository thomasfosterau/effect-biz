/** What the suites of parties run over: the module's tables in a database. */
import { layer } from "@effect/vitest";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import { Birthday, locale, Loyalty } from "../../../core/tests/party/fixtures.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import { PartyStores } from "../../src/party/internal/stores.ts";
import type { Database, On } from "../databases.ts";

/** The module's tables and what its services are built on, over a database. */
const storesIn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.mergeAll(PartyStores.layer, SqlCompanies.layer, SqlOutbox.layer()).pipe(
    Layer.provideMerge(
      Layer.effectDiscard(Migrator.run([Foundation.module, PartyDirectory.module])),
    ),
    Layer.provideMerge(database),
    Layer.orDie,
  );

/** The services of parties over a database, under an authoriser, with everything beneath them exposed. */
export const servicesOn = <E>(
  database: Layer.Layer<Database, E>,
  authorizer: Layer.Layer<Auth.Authorizer.Authorizer> = Authorization.layerPermissive,
) =>
  PartyDirectory.layer.pipe(
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(storesIn(database)),
    Layer.provideMerge(Id.layerSequential),
    Layer.provide([Localisation.layer([locale]), Extension.layer([Loyalty, Birthday]), authorizer]),
  );

type Services = Layer.Success<ReturnType<typeof servicesOn>>;

/** A database under test, whose failures to start are defects. */
export type Store = On<never>;

/** Registers a case of a suite, as `it.effect` does. */
export interface Cases<R> {
  readonly effect: <A, E>(name: string, run: () => Effect.Effect<A, E, R | Scope.Scope>) => void;
}

/** The services over a database, new for each case, on a live clock: a command that conflicts waits before it runs again. */
export const suite =
  ({ name, database, guard }: Store, authorizer = Authorization.layerPermissive) =>
  (title: string, cases: (it: Cases<Services>) => void): void =>
    layer(servicesOn(database, authorizer), { buildPerTest: true, excludeTestServices: true })(
      `${title}, ${name}`,
      (it) => {
        cases({
          effect: (label, run) =>
            it.effect(label, (ctx) => Effect.andThen(guard(ctx), Effect.suspend(run))),
        });
      },
    );
