/**
 * Core's `Company` over SQL passes core's repository contract and serves
 * `Company.create` / `update` / `archive`, on SQLite.
 */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlUnitOfWork from "../../src/sql/SqlUnitOfWork.ts";
import * as TestingSql from "../../src/sql/Testing.ts";
import { input, subject } from "./companies.ts";

const services = Layer.mergeAll(
  SqlCompanies.layer,
  Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module]))),
  Id.layerSequential,
  Localisation.layerDefault,
).pipe(Layer.provideMerge(SqlUnitOfWork.layer()), Layer.provideMerge(TestingSql.layerSqlite));

layer(services, { buildPerTest: true, excludeTestServices: true })(
  "Company's repository contract on SQLite",
  (it) => {
    Array.forEach(Testing.repositoryContract(subject), (contractCase) =>
      it.effect(contractCase.name, () => contractCase.run),
    );
  },
);

layer(services, { buildPerTest: true, excludeTestServices: true })("Company on SQLite", (it) => {
  it.effect("creates, finds, updates and archives a company, its nested values intact", () =>
    Effect.gen(function* () {
      const created = yield* Company.create(input);
      expect(yield* Company.get(created.id)).toEqual(created);
      const found = yield* Company.find({
        search: "example",
        eq: { country: Company.CountryCode.make("AU") },
      });
      expect(Array.map(found.items, (company) => company.id)).toEqual([created.id]);
      const renamed = yield* Company.update(subject.change(created));
      expect(renamed.audit.version).toBe(2);
      expect((yield* Company.get(created.id)).registrations).toEqual(input.registrations);
      yield* Company.archive(created.id, 2);
      expect(yield* Company.list).toEqual([]);
    }).pipe(
      Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1")),
      Actor.withActor(Actor.system("company-test")),
    ),
  );
});
