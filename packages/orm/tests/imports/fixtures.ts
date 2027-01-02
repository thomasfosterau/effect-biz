import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import type * as ImportJob from "@thomasfosterau/effect-biz/imports/ImportJob";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Hr from "../../src/hr/Hr.ts";
import * as Imports from "../../src/imports/Imports.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import type { Database } from "../databases.ts";
import * as HrFixtures from "../hr/fixtures.ts";

/** What happens after a department of a code is saved, in the same unit of work. */
type Fate = (code: string) => Effect.Effect<void, BizError.BizError>;

/** What a case has happen to the rows it saves. */
export class Fates extends Context.Service<Fates, Ref.Ref<Fate>>()("test/Fates") {
  static readonly layer = Layer.effect(
    Fates,
    Ref.make<Fate>(() => Effect.void),
  );
  /** Has this happen from now on. */
  static readonly set = (fate: Fate) => Fates.use(Ref.set(fate));
}

const importers = Effect.fnUntraced(function* () {
  const fates = yield* Fates;
  const departments = yield* DepartmentImporter.departments;

  return [
    {
      ...departments,
      read: (cells: Importer.Cells, columns: ReadonlyArray<string>) =>
        Result.map(departments.read(cells, columns), (reading) => ({
          ...reading,
          create: (ids: Importer.Cells) =>
            Effect.tap(reading.create(ids), () =>
              Effect.flatMap(Ref.get(fates), (fate) => fate(cells["code"] ?? "")),
            ),
        })),
    },
  ];
});

/** Imports of departments, over HR in a database. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Imports.layer.pipe(
    Layer.provideMerge(Importer.layer(importers())),
    Layer.provideMerge(Layer.merge(Fates.layer, BlobStore.layerMemory)),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(
          Migrator.run([Foundation.module, PartyDirectory.module, Hr.module, Imports.module]),
        ),
      ).pipe(Layer.provideMerge(HrFixtures.servicesOn(database))),
    ),
  );

/** Runs an effect for a new company. */
export const { inCompany } = HrFixtures;

/** A file of departments. */
export const fileOf = (...lines: ReadonlyArray<string>) =>
  ["code,name,parent", ...lines].join("\n");

/** Starts an import of a file of departments from the old system. */
export const start = (content: string, input: Partial<ImportJob.StartInput> = {}) =>
  ImportJobs.ImportJobs.use((jobs) =>
    jobs.start({
      importer: "hr.departments",
      source: "old",
      fileName: "departments.csv",
      content,
      ...input,
    }),
  );

/** Starts an import and checks all of it. */
export const checked = Effect.fnUntraced(function* (...given: Parameters<typeof start>) {
  const { id } = yield* start(...given);
  return yield* ImportJobs.ImportJobs.use((jobs) => jobs.check(id));
});

/** Starts an import, checks it and saves it. */
export const imported = Effect.fnUntraced(function* (...given: Parameters<typeof start>) {
  const { id } = yield* checked(...given);
  return yield* ImportJobs.ImportJobs.use((jobs) => jobs.commit(id));
});

/** What was wrong: the line, the field, and the code. */
export const problemsOf = (id: ImportJob.ImportJobId) =>
  ImportJobs.ImportJobs.use((jobs) =>
    Effect.map(jobs.problems(id), ({ items }) =>
      Array.map(items, ({ line, field, code }) => [line, Option.getOrElse(field, () => ""), code]),
    ),
  );

/** Every department there is, of any company: its code, its name and its parent's code. */
export const departments = Effect.fnUntraced(function* () {
  const { items } = yield* Departments.Departments.use((service) =>
    service.find({ sort: [{ field: "name" }] }),
  );

  return Array.map(items, ({ code, name, parentId }) => [
    code,
    name,
    Option.match(
      Option.flatMap(parentId, (id) => Array.findFirst(items, (each) => each.id === id)),
      { onNone: () => "", onSome: (parent) => parent.code },
    ),
  ]);
});
